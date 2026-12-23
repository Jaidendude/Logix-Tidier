// Logix Tidier. Double-click "Tidy Flux.bat", or: node tidy.mjs <port or auto> "<slot name>" preview|apply|undo
// GNU GPL v3, with an additional permission for elkjs: see LICENSE and LICENSE-EXCEPTION.md
import { open, PF, rotate } from './link.mts';
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import ElkLib from 'elkjs/lib/elk.bundled.js';
import { createInterface } from 'node:readline/promises';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { findLinks } from './find-port.mts';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const ELK: any = ElkLib;
let ME = ''; // your own user slot may be searched; other people's never are
const PX = 0.0009375;
const args = process.argv.slice(2);
const rl = createInterface({ input: process.stdin, output: process.stdout });
const ask = async (q: string, d = '') => (await rl.question(q + (d ? ` [${d}]` : '') + ': ')).trim() || d;

const plain = (s: string) => (s || '').replace(/<[^>]*>/g, '').trim();
const isFlux = (c: any) => c.componentType.startsWith('[ProtoFluxBindings]');
const pf = (n: any) => (n.components || []).find(isFlux);
const nodesOf = (lg: any) => (lg.children || []).filter((n: any) => pf(n));
const members = (c: any): [string, any][] => Object.entries(c.members || {});
const refsIn = (name: string, v: any): [string, any][] => v?.$type === 'reference' ? [[name, v]] : v?.$type === 'list' ? (v.elements || []).map((e: any, j: number) => [name + '.' + j, e]) : [];
const connections = (lg: any, ignore = new Set<string>()) => { const m = new Map<string, string | null>();
  for (const n of nodesOf(lg)) for (const c of n.components.filter(isFlux)) if (!ignore.has(c.id)) for (const [k, v] of members(c)) for (const [, r] of refsIn(k, v)) m.set(r.id, r.targetId ?? null); return m; };
const qmul = (a: any, b: any) => ({ w: a.w*b.w - a.x*b.x - a.y*b.y - a.z*b.z, x: a.w*b.x + a.x*b.w + a.y*b.z - a.z*b.y, y: a.w*b.y - a.x*b.z + a.y*b.w + a.z*b.x, z: a.w*b.z + a.x*b.y - a.y*b.x + a.z*b.w });
const qinv = (q: any) => ({ x: -q.x, y: -q.y, z: -q.z, w: q.w });

// ---------- planning: where everything goes, and which wires need relays ----------
async function plan(lg: any) {
  const N = nodesOf(lg);
  const nodes = N.map((n: any) => {
    const ports: any[] = []; let size = [128, 72];
    const walk = (s: any, T: any, row: string, side: string | null) => {
      const lp = s.position.value, r = rotate(T.q, { x: lp.x*T.k, y: lp.y*T.k, z: lp.z*T.k });
      const M = { p: { x: T.p.x+r.x, y: T.p.y+r.y }, q: qmul(T.q, s.rotation.value), k: T.k*s.scale.value.x };
      const nm = s.name.value;
      if (nm === 'Inputs & Operations') side = 'in'; if (nm === 'Outputs & Impulses') side = 'out';
      if (nm === '<WIRE_POINT>' && side) ports.push({ name: row, side, x: M.p.x/PX, y: M.p.y/PX });
      const next = side && (s.components||[]).some((c: any) => c.componentType.endsWith('LayoutElement')) ? nm : row;
      (s.children||[]).forEach((c: any) => walk(c, M, next, side));
    };
    const ui = (n.children||[]).find((c: any) => c.name.value === '<NODE_UI>');
    if (ui) { walk(ui, { p: {x:0,y:0,z:0}, q: {x:0,y:0,z:0,w:1}, k: 1 }, '', null);
      const b = ui.components.find((c: any) => c.componentType.endsWith('BoxCollider'))?.members.Size.value; if (b) size = [b.x, b.y]; }
    return { name: n.name.value, size, ports };
  });
  const owner = new Map<string, { i: number, name: string }>();
  N.forEach((n: any, i: number) => n.components.forEach((c: any) => { owner.set(c.id, { i, name: '*' });
    for (const [k, v] of members(c)) { if (v?.id) owner.set(v.id, { i, name: k }); if (v?.$type === 'list') v.elements.forEach((e: any, j: number) => e?.id && owner.set(e.id, { i, name: k+'.'+j })); } }));
  const port = (i: number, side: string, name: string) => { const ps = nodes[i].ports.filter((p: any) => p.side === side); const [m, j] = name.split('.');
    let k = ps.findIndex((p: any) => p.name === name || (p.name === m && j === undefined));
    if (k < 0 && j !== undefined) { const l = ps.map((p: any, q: number) => [p, q]).filter(([p]: any) => p.name === j || p.name.startsWith(m)); k = l.length > +j ? l[+j][1] : l[0]?.[1] ?? -1; }
    if (k < 0 && ps.length === 1) k = 0; return k; };
  const wires: any[] = [];
  N.forEach((n: any, i: number) => n.components.filter(isFlux).forEach((c: any) => {
    for (const [k, v] of members(c)) for (const [name, r] of refsIn(k, v)) {
      const t = r?.targetId && owner.get(r.targetId); if (!t || t.i === i) continue;
      const imp = port(i, 'out', name) >= 0 && nodes[i].ports.some((p: any) => p.side === 'out' && p.name === name.split('.')[0]);
      const w: any = imp ? { s: i, sp: port(i, 'out', name), d: t.i, dp: port(t.i, 'in', t.name), imp }
        : { s: t.i, sp: port(t.i, 'out', t.name), d: i, dp: port(i, 'in', name), imp };
      Object.assign(w, { holder: i, comp: c.id, path: name, target: r.targetId, type: v.targetType ?? r.targetType });
      if (w.dp < 0 && imp && nodes[t.i].ports.some((p: any) => p.side === 'in')) w.dp = 0;
      if (w.sp >= 0 && w.dp >= 0) wires.push(w);
    }
  }));

  const P = (i: number, side: string, k: number) => nodes[i].ports.filter((p: any) => p.side === side)[k];
  const id = (i: number, side: string, k: number) => `n${i}${side}${k}`;
  const graph = { id: 'root', layoutOptions: { 'elk.algorithm': 'layered', 'elk.direction': 'RIGHT', 'elk.edgeRouting': 'ORTHOGONAL',
    'elk.spacing.nodeNode': '45', 'elk.spacing.edgeNode': '50', 'elk.spacing.edgeEdge': '48', 'elk.layered.spacing.nodeNodeBetweenLayers': '60',
    'elk.layered.spacing.edgeNodeBetweenLayers': '50', 'elk.layered.spacing.edgeEdgeBetweenLayers': '48', 'elk.layered.thoroughness': '40',
    'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX', 'elk.spacing.componentComponent': '120', 'elk.aspectRatio': '2.2' },
    children: nodes.map((n: any, i: number) => ({ id: 'n'+i, width: n.size[0], height: n.size[1], layoutOptions: { 'elk.portConstraints': 'FIXED_POS' },
      ports: ['in','out'].flatMap(side => n.ports.filter((p: any) => p.side === side).map((p: any, k: number) => ({ id: id(i, side, k), width: 1, height: 1, x: side === 'in' ? -1 : n.size[0], y: n.size[1]/2 - p.y, layoutOptions: { 'elk.port.side': side === 'in' ? 'WEST' : 'EAST' } }))) })),
    edges: wires.map((w, k) => ({ id: 'e'+k, sources: [id(w.s, 'out', w.sp)], targets: [id(w.d, 'in', w.dp)] })) };
  const out = await new ELK().layout(graph);
  const pos = out.children.map((c: any) => [c.x + c.width/2, -(c.y + c.height/2)]);
  // the game's wire curve; u and v are the directions the wire leaves and arrives in
  const curve = (a: number[], b: number[], u: any, v: any) => { if (typeof u === 'number') { u = [u, 0]; v = [-v, 0]; }
    const d = Math.hypot(b[0]-a[0], b[1]-a[1]), t0 = Math.min(128, d/2), r: number[][] = [];
    for (let k = 0; k <= 40; k++) { const t = k/40, s = t < .5 ? (2*t)**4/2 : 1-(2-2*t)**4/2; const f = [a[0]+u[0]*t0*t, a[1]+u[1]*t0*t], g = [b[0]-v[0]*t0*(1-t), b[1]-v[1]*t0*(1-t)]; r.push([f[0]+(g[0]-f[0])*s, f[1]+(g[1]-f[1])*s]); } return r; };
  const hits = (pts: number[][], skip: number[]) => nodes.filter((n: any, i: number) => !skip.includes(i) && pts.some((p, q) => q > 0 && [0,.2,.4,.6,.8].some(u =>
    Math.abs(pts[q-1][0]+(p[0]-pts[q-1][0])*u - pos[i][0]) < n.size[0]/2-3 && Math.abs(pts[q-1][1]+(p[1]-pts[q-1][1])*u - pos[i][1]) < n.size[1]/2-3))).length;
  const end = (i: number, side: string, k: number) => [pos[i][0] + P(i, side, k).x, pos[i][1] + P(i, side, k).y];
  const relays: any[] = [], keys = new Map<string, number>();
  // Bus lines: a wire that climbs far, runs backwards or crosses a panel follows its own lane,
  // with relays just after each corner. Relays turned 90 degrees carry the vertical runs.
  wires.forEach((w, k) => {
    w.chain = [];
    const a = end(w.s, 'out', w.sp), b = end(w.d, 'in', w.dp);
    if (b[0] - a[0] >= 30 && Math.abs(b[1] - a[1]) < 130 && !hits(curve(a, b, 1, -1), [w.s, w.d])) return;
    // only reroute wire kinds a plain relay can carry; anything else stays direct
    if (w.imp ? /Async/.test(w.type) : !/INode(Value|Object)Output</.test(w.type)) return;
    const sec = out.edges[k].sections?.[0]; if (!sec) return;
    const pts = [sec.startPoint, ...(sec.bendPoints||[]), sec.endPoint].map((p: any) => [p.x, -p.y]);
    const way: { x: number, y: number, d: number[] }[] = [];
    for (let q = 1; q < pts.length; q++) {
      const p0 = pts[q-1], p1 = pts[q], len = Math.hypot(p1[0]-p0[0], p1[1]-p0[1]); if (len < 1) continue;
      const d = [Math.round((p1[0]-p0[0])/len), Math.round((p1[1]-p0[1])/len)], vert = d[1] !== 0;
      const first = q === 1, last = q === pts.length-1;
      const put = (t: number) => way.push({ x: p0[0]+d[0]*t, y: p0[1]+d[1]*t, d });
      const inset = vert ? 60 : 40;
      if (first && !vert) { if (len > 160) put(len - inset); }
      else if (last && !vert) { if (len > 160) put(inset); }
      else if (len > 2*inset + 50) { put(inset); put(len - inset); }
      else if (len > 40) put(len/2);
    }
    // wires may share a relay only if everything upstream (values) or downstream (impulses) of it is identical
    const make = (p: any, key: string) => { let r = keys.get(key); if (r === undefined) { r = relays.push({ x: p.x, y: p.y, d: p.d }) - 1; keys.set(key, r); } return r; };
    const where = (p: any) => `${Math.round(p.x/24)},${Math.round(p.y/24)},${p.d}`;
    const chain: number[] = new Array(way.length);
    if (w.imp) { let key = 'i' + w.target; for (let q = way.length-1; q >= 0; q--) { key += '|' + where(way[q]); chain[q] = make(way[q], key); } }
    else { let key = 'd' + w.target; for (let q = 0; q < way.length; q++) { key += '|' + where(way[q]); chain[q] = make(way[q], key); } }
    w.chain = chain;
  });
  const side = (r: number, k: number) => { const R = relays[r]; return [R.x + R.d[0]*16*k, R.y + R.d[1]*16*k]; };
  // drop every relay that isn't needed: without it the wires must stay clear of panels and still run level or upright
  const link = (w: any, A: number | null, B: number | null) => {
    const a = A !== null ? side(A, 1) : end(w.s, 'out', w.sp), b = B !== null ? side(B, -1) : end(w.d, 'in', w.dp);
    const c = curve(a, b, A !== null ? relays[A].d : [1, 0], B !== null ? relays[B].d : [1, 0]);
    const dx = b[0]-a[0], dy = Math.abs(b[1]-a[1]);
    const tidy = (dy < 30 && dx > 0) || Math.abs(dx) < 20 || (A === null && B === null && dy < 130 && dx >= 30);
    return tidy && !hits(c, [A === null ? w.s : -1, B === null ? w.d : -1]); };
  for (let pass = 0; pass < 3; pass++) for (let r = 0; r < relays.length; r++) {
    const through = wires.filter(w => w.chain.includes(r));
    if (through.length && through.every(w => { const i = w.chain.indexOf(r); return link(w, i > 0 ? w.chain[i-1] : null, i < w.chain.length-1 ? w.chain[i+1] : null); }))
      through.forEach(w => w.chain = w.chain.filter((x: number) => x !== r));
  }
  const used = [...new Set<number>(wires.flatMap(w => w.chain))], renum = new Map(used.map((r, i) => [r, i]));
  wires.forEach(w => w.chain = w.chain.map((r: number) => renum.get(r)));
  relays.splice(0, relays.length, ...used.map(r => relays[r]));
  let behind = 0;
  wires.forEach(w => { const hop: any[] = [null, ...w.chain, null]; w.curves = [];
    for (let q = 0; q < hop.length-1; q++) { const A = hop[q], B = hop[q+1];
      const a = A !== null ? side(A, 1) : end(w.s, 'out', w.sp), b = B !== null ? side(B, -1) : end(w.d, 'in', w.dp);
      const c = curve(a, b, A !== null ? relays[A].d : [1, 0], B !== null ? relays[B].d : [1, 0]); w.curves.push(c);
      behind += hits(c, [A === null ? w.s : -1, B === null ? w.d : -1]); } });
  return { nodes, pos, relays, wires, behind, size: [out.width*PX, out.height*PX] };
}

// ---------- preview picture ----------
function picture(pl: any) {
  const xs = [...pl.pos.map((p: any) => p[0]), ...pl.relays.map((r: any) => r.x)], ys = [...pl.pos.map((p: any) => p[1]), ...pl.relays.map((r: any) => r.y)];
  const x0 = Math.min(...xs)-200, x1 = Math.max(...xs)+200, y0 = Math.min(...ys)-200, y1 = Math.max(...ys)+200;
  const X = (x: number) => (x-x0).toFixed(1), Y = (y: number) => (y1-y).toFixed(1), esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const wires = pl.wires.flatMap((w: any) => w.curves.map((c: number[][]) => `<polyline points="${c.map(p => X(p[0]) + ',' + Y(p[1])).join(' ')}" stroke="${w.imp ? '#e6e6c8' : '#3cc8c8'}"/>`)).join('');
  const panels = pl.nodes.map((n: any, i: number) => { const [x, y] = pl.pos[i], [a, b] = n.size;
    return `<rect x="${X(x-a/2)}" y="${Y(y+b/2)}" width="${a}" height="${b}"/><text x="${X(x-a/2+4)}" y="${Y(y+b/2-16)}">${esc(plain(n.name).slice(0, 18))}</text>`; }).join('');
  const dots = pl.relays.map((r: any) => `<circle cx="${X(r.x)}" cy="${Y(r.y)}" r="12"/>`).join('');
  return `<!doctype html><meta charset="utf-8"><title>ProtoFlux preview</title><style>body{margin:0;background:#262a32}svg{width:100%;height:auto;cursor:zoom-in}svg.big{width:${Math.round(x1-x0)}px;cursor:zoom-out}
polyline{fill:none;stroke-width:8}rect{fill:#181c24;stroke:#7896b4;stroke-width:2}text{fill:#f0f0f0;font:13px Arial}circle{fill:#ff963c}</style>
<svg viewBox="0 0 ${Math.round(x1-x0)} ${Math.round(y1-y0)}" onclick="this.classList.toggle('big')">${wires}${panels}${dots}</svg>`;
}

// ---------- world ----------
async function findFlux(s: any, query: string) {
  const root = await s.getSlot('Root', 1, false);
  // a slot matches if its own name, or the name of anything it sits inside, contains the text
  const found: any[] = [], q = query.toLowerCase();
  for (const top of root.children) {
    if (/^User /.test(top.name.value) && (!ME || !plain(top.name.value).toLowerCase().includes(ME.toLowerCase()))) continue;
    const walk = (n: any, path: string[]) => { if (n.name.value === '<NODE_UI>') return;
      const p = [...path, plain(n.name.value)], nodes = nodesOf(n);
      const unpacked = nodes.filter((x: any) => (x.children || []).some((c: any) => c.name.value === '<NODE_UI>')).length;
      if (nodes.length > 1 && p.join(' / ').toLowerCase().includes(q)) found.push({ id: n.id, path: p.join(' / '), count: nodes.length, unpacked });
      (n.children || []).forEach((c: any) => walk(c, p)); };
    walk(await s.getSlot(top.id, -1, true), []);
  }
  // copies of the same thing are common: offer only the unpacked ones when there are any
  const open_ = found.filter(f => f.unpacked === f.count);
  return open_.length ? open_ : found;
}
async function frame(s: any, lg: any) {
  const chain: any[] = []; let cur: any = await s.getSlot(lg.id, 0, false);
  while (cur) { chain.unshift(cur); const p = cur.parent?.targetId; cur = p && p !== 'Root' ? await s.getSlot(p, 0, false) : null; }
  let P = { x: 0, y: 0, z: 0 }, Q: any = { x: 0, y: 0, z: 0, w: 1 }, K = 1;
  for (const c of chain) { const l = c.position.value, r = rotate(Q, { x: l.x*K, y: l.y*K, z: l.z*K }); P = { x: P.x+r.x, y: P.y+r.y, z: P.z+r.z }; Q = qmul(Q, c.rotation.value); K *= c.scale.value.x; }
  return { P, Q, K };
}
// how far the nodes (their middle) are from the slot that holds them
async function strayed(s: any, lg: any) {
  const { P, Q, K } = await frame(s, lg);
  const offs = nodesOf(lg).map((n: any) => { const l = n.position.value; return rotate(Q, { x: l.x*K, y: l.y*K, z: l.z*K }); });
  const med = (k: 'x'|'y'|'z') => offs.map((p: any) => p[k]).sort((a: number, b: number) => a-b)[offs.length >> 1];
  return Math.hypot(med('x'), med('y'), med('z'));
}
async function apply(s: any, lg: any, pl: any, file: string, home = false) {
  const N = nodesOf(lg), { P, Q, K } = await frame(s, lg);
  const world = (l: any) => { const r = rotate(Q, { x: l.x*K, y: l.y*K, z: l.z*K }); return { x: P.x+r.x, y: P.y+r.y, z: P.z+r.z }; };
  const local = (w: any) => { const r = rotate(qinv(Q), { x: w.x-P.x, y: w.y-P.y, z: w.z-P.z }); return { x: r.x/K, y: r.y/K, z: r.z/K }; };
  const yaws: Record<number, number> = {};
  for (const n of N) { const f = rotate(qmul(Q, n.rotation.value), { x: 0, y: 0, z: 1 }); const a = Math.round(Math.atan2(f.x, f.z)*180/Math.PI); yaws[a] = (yaws[a]||0)+1; }
  const yaw = +Object.entries(yaws).sort((a, b) => b[1]-a[1])[0][0]*Math.PI/180;
  const qy = { x: 0, y: Math.sin(yaw/2), z: 0, w: Math.cos(yaw/2) }, right = rotate(qy, { x: 1, y: 0, z: 0 });
  const wp = N.map((n: any) => world(n.position.value));
  const med = (k: 'x'|'y'|'z') => wp.map((p: any) => p[k]).sort((a: number, b: number) => a-b)[wp.length >> 1];
  const anchor = home ? P : { x: med('x'), y: med('y'), z: med('z') }; // where the middle of the tidy ProtoFlux goes
  const all = [...pl.pos, ...pl.relays.map((r: any) => [r.x, r.y])];
  const mid = (i: number) => (Math.min(...all.map(v => v[i])) + Math.max(...all.map(v => v[i])))/2;
  const xc = mid(0), yc = mid(1), ylo = Math.min(...all.map(v => v[1]));
  const cy = Math.max(anchor.y, 0.3 + (yc-ylo)*PX); // never sink below the floor
  const at = (x: number, y: number) => local({ x: anchor.x+right.x*(x-xc)*PX, y: cy+(y-yc)*PX, z: anchor.z+right.z*(x-xc)*PX });
  const rot = qmul(qinv(Q), qy), scale = 1/K, H = Math.SQRT1_2;
  const turned = ([dx, dy]: number[]) => dx === 1 ? rot : dx === -1 ? qmul(rot, { x: 0, y: 1, z: 0, w: 0 }) : qmul(rot, { x: 0, y: 0, z: dy * H, w: H });

  const types: string[] = [], links: any[] = [], switches: any[] = [];
  for (const w of pl.wires) { const ch = w.chain; if (!ch.length) continue;
    if (w.imp) { ch.forEach((r: number, k: number) => { types[r] = 'ContinuationRelay'; links[r] = k === ch.length-1 ? { orig: w.target } : { relay: ch[k+1] }; }); switches.push({ w, relay: ch[0] }); }
    else { const m = String(w.type).match(/INode(Value|Object)Output<(.+)>$/)!;
      ch.forEach((r: number, k: number) => { types[r] = (m[1] === 'Value' ? 'ValueRelay<' : 'ObjectRelay<') + m[2] + '>'; links[r] = k === 0 ? { orig: w.target } : { relay: ch[k-1] }; }); switches.push({ w, relay: ch[ch.length-1] }); } }

  const RL: any[] = []; const save = (done: boolean) => writeFileSync(file, JSON.stringify({ id: lg.id, before: lg, relays: RL.map(r => ({ slot: r.slot, id: r.id })), done }));
  save(false);
  for (let r = 0; r < pl.relays.length; r++) { const x = pl.relays[r];
    const n = await s.node(lg.id, PF + types[r], {}, { pos: at(x.x, x.y), rotation: turned(x.d), scale }); RL.push({ slot: n.slot, id: n.id, members: n.comp.members }); save(false); }
  const setRef = async (compId: string, comp: any, path: string, target: string) => { const [m, j] = path.split('.'); const v = comp.members[m];
    if (j === undefined) await s.wire(compId, { [m]: { $type: 'reference', id: v.id, targetId: target } });
    else { v.elements[+j].targetId = target; await s.wire(compId, { [m]: { $type: 'list', id: v.id, elements: v.elements.map((e: any) => ({ $type: 'reference', id: e.id, targetId: e.targetId })) } }); } };
  for (let r = 0; r < links.length; r++) { const v = links[r], mem = types[r] === 'ContinuationRelay' ? 'Next' : 'Input';
    await s.wire(RL[r].id, { [mem]: { $type: 'reference', id: RL[r].members[mem].id, targetId: v.orig ?? RL[v.relay].id } }); }
  const comps = new Map<string, any>(N.flatMap((n: any) => n.components.map((c: any) => [c.id, structuredClone(c)])));
  for (const sw of switches) await setRef(sw.w.comp, comps.get(sw.w.comp), sw.w.path, RL[sw.relay].id);
  await Promise.all(N.map((n: any, i: number) => s.send({ $type: 'updateSlot', data: { id: n.id, position: { value: at(pl.pos[i][0], pl.pos[i][1]) }, rotation: { value: rot }, scale: { value: { x: scale, y: scale, z: scale } } } })));
  if (RL.length) await s.reinit(RL.map(r => r.slot));
  save(true);

  // check every original connection still ends in the same place
  const now = await s.getSlot(lg.id, -1, true);
  const via = new Map<string, string>();
  for (const n of nodesOf(now)) for (const c of n.components) if (RL.some(r => r.id === c.id)) via.set(c.id, (c.members.Input ?? c.members.Next)?.targetId);
  const A = connections(lg), B = connections(now, new Set(via.keys()));
  let bad = 0; for (const [k, v] of A) { let x = B.get(k) ?? null, n = 0; while (x && via.has(x) && n++ < 20) x = via.get(x)!; if (x !== v) bad++; }
  console.log(bad ? `WARNING: ${bad} of ${A.size} connections differ. Run this again and choose undo.` : `Done. All ${A.size} connections checked and unchanged. ${RL.length} relays added.`);
}
async function undo(s: any, file: string) {
  const b = JSON.parse(readFileSync(file, 'utf8')); const lg = await s.getSlot(b.id, -1, true);
  const here = new Set(nodesOf(lg).map((n: any) => n.id));
  if (!nodesOf(b.before).every((n: any) => here.has(n.id))) throw new Error('Nodes have changed or the world was reloaded, so this backup no longer matches.');
  const A = connections(b.before), B = connections(lg);
  for (const n of nodesOf(b.before)) for (const c of n.components.filter(isFlux)) for (const [k, v] of members(c)) {
    const refs = refsIn(k, v); if (!refs.some(([, r]) => B.get(r.id) !== A.get(r.id))) continue;
    await s.wire(c.id, { [k]: v.$type === 'list' ? { $type: 'list', id: v.id, elements: v.elements.map((e: any) => ({ $type: 'reference', id: e.id, targetId: e.targetId })) } : { $type: 'reference', id: v.id, targetId: v.targetId } });
  }
  for (const r of b.relays) if (here.has(r.slot)) await s.send({ $type: 'removeSlot', slotId: r.slot });
  for (const n of nodesOf(b.before)) await s.send({ $type: 'updateSlot', data: { id: n.id, position: n.position, rotation: n.rotation, scale: n.scale } });
  console.log('Put back as it was.');
}

// "Please wait" with moving dots; anything printed meanwhile goes on its own clean line
async function busy<T>(job: () => Promise<T>): Promise<T> {
  let n = 0; const log = console.log, clear = () => process.stdout.write('\r' + ' '.repeat(20) + '\r');
  const tick = () => process.stdout.write('\rPlease wait' + '.'.repeat(n++ % 4).padEnd(3));
  tick(); const timer = setInterval(tick, 400);
  console.log = (...a: any[]) => { clear(); log(...a); };
  try { return await job(); } finally { clearInterval(timer); console.log = log; clear(); }
}

// ---------- main ----------
mkdirSync(HERE + 'backups', { recursive: true });
const portFile = HERE + 'last-port.txt';
const given = args[0] && args[0] !== 'auto' ? args[0] : '';
const search = given ? null : findLinks(); // listens while the questions below are answered
const nameFile = HERE + 'my-username.txt';
ME = existsSync(nameFile) ? readFileSync(nameFile, 'utf8').trim() : '';
if (!ME && !args[1]) { ME = await ask('Your Resonite username (so your own avatar can be searched)'); if (ME) writeFileSync(nameFile, ME); }
const query = args[1] || await ask('Name (or part of the name) of the slot holding the ProtoFlux');
async function choosePort() {
  console.log('Looking for your world (up to 20 seconds)');
  const links = await busy(() => search!), title = (l: any) => plain(l.name) || 'unnamed world';
  if (links.length === 1) { console.log(`Found: ${title(links[0])} (port ${links[0].port})`); return String(links[0].port); }
  if (links.length > 1) {
    if (args[1]) throw new Error('More than one world has ResoniteLink on. Give the port: ' + links.map(l => `${l.port} = ${title(l)}`).join(', '));
    console.log('More than one world has ResoniteLink on:'); links.forEach((l, i) => console.log(`  ${i+1}. ${title(l)}  (port ${l.port})`));
    const l = links[+(await ask('Which number')) - 1]; if (!l) throw new Error('No such number.'); return String(l.port); }
  if (args[1]) throw new Error('No world with ResoniteLink on was found. Switch it on in the dash (Session tab).');
  console.log('No world found. You must be hosting it, with ResoniteLink switched on (dash > Session tab).');
  return ask('Switch it on, then type its port', existsSync(portFile) ? readFileSync(portFile, 'utf8') : '');
}
let s: any;
try {
  const port = given || await choosePort();
  s = await open('ws://localhost:' + port);
  writeFileSync(portFile, port);
  const found = await findFlux(s, query);
  if (!found.length) throw new Error('Nothing with that name has ProtoFlux in it.');
  let pick = found[0];
  if (found.length > 1) { found.forEach((f, i) => console.log(`  ${i+1}. ${f.path}  (${f.count} nodes, ${f.unpacked} unpacked)`));
    pick = found[+(await ask('Which number')) - 1]; if (!pick) throw new Error('No such number.'); }
  console.log(`Using: ${pick.path} (${pick.count} nodes)`);
  await s.scope(pick.id);
  const mode = args[2] || await ask('tidy, or undo the last tidy of this slot', 'tidy');
  const tag = pick.path.replace(/[^\w]+/g, '_').slice(-60);
  if (mode === 'undo') {
    const last = readdirSync(HERE + 'backups').filter(f => f.startsWith(tag + '.')).sort().at(-1); if (!last) throw new Error('No backup for this slot.');
    await busy(() => undo(s, HERE + 'backups/' + last));
  } else {
    const lg = await s.getSlot(pick.id, -1, true);
    const unpacked = nodesOf(lg).filter((n: any) => (n.children || []).some((c: any) => c.name.value === '<NODE_UI>')).length;
    if (unpacked < nodesOf(lg).length) throw new Error(`Only ${unpacked} of ${nodesOf(lg).length} nodes are unpacked. Unpack the ProtoFlux first.`);
    console.log('Working out a layout...');
    const pl = await plan(lg);
    writeFileSync(HERE + 'preview.html', picture(pl));
    console.log(`${pl.nodes.length} nodes, ${pl.wires.length} wires, ${pl.relays.length} new relays, size ${pl.size[0].toFixed(1)} x ${pl.size[1].toFixed(1)} m, about ${pl.behind} wire/panel clips.`);
    const away = await strayed(s, lg);
    if (away > 5) console.log(`Note: this ProtoFlux is ${away.toFixed(0)} m away from the slot it is under.`);
    if (mode !== 'preview') {
      let go = mode === 'apply';
      if (!args[2]) { spawn('cmd', ['/c', 'start', '', HERE + 'preview.html'], { detached: true });
        console.log('\nLook at the preview. SAVE YOUR WORLD before applying: rewiring live ProtoFlux can crash it.');
        go = (await ask('Type yes to apply')).toLowerCase() === 'yes'; }
      if (go) {
        const again = await s.getSlot(pick.id, -1, true);
        if (JSON.stringify([...connections(again)]) !== JSON.stringify([...connections(lg)])) throw new Error('The ProtoFlux changed while you were looking. Run again.');
        const home = away > 5 && !args[2] && (await ask('Bring it back to the slot? (no leaves it where it is)', 'yes')).toLowerCase().startsWith('y');
        await busy(() => apply(s, again, pl, `${HERE}backups/${tag}.${new Date().toISOString().replace(/[:.]/g, '-')}.json`, home));
      } else console.log('Nothing changed.');
    }
  }
} catch (e: any) { console.log('Stopped: ' + e.message); }
finally { s?.close(); rl.close(); }

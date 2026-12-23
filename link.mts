// The part of ResoniteLink the tidier needs: reading slots, and edits kept inside one chosen slot.
import { ResoniteLinkClient } from './resolink/client.ts';

export const PF = '[ProtoFluxBindings]FrooxEngine.ProtoFlux.Runtimes.Execution.Nodes.';
export const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

type V3 = { x: number, y: number, z: number }; type Q = { x: number, y: number, z: number, w: number };
const qmul = (a: Q, b: Q): Q => ({ w: a.w*b.w - a.x*b.x - a.y*b.y - a.z*b.z, x: a.w*b.x + a.x*b.w + a.y*b.z - a.z*b.y, y: a.w*b.y - a.x*b.z + a.y*b.w + a.z*b.x, z: a.w*b.z + a.x*b.y - a.y*b.x + a.z*b.w });
export const rotate = (q: Q, v: V3): V3 => { const p = qmul(qmul(q, { ...v, w: 0 }), { x: -q.x, y: -q.y, z: -q.z, w: q.w }); return { x: p.x, y: p.y, z: p.z }; };

/** Slot name the game gives a node spawned by hand: type name, generics as `N (ValueInput<float> -> "ValueInput`1"). */
export function slotNameFor(type: string): string {
  const t = type.replace(/^\[[^\]]+\]/, ''); const lt = t.indexOf('<');
  const name = (lt < 0 ? t : t.slice(0, lt)).split('.').pop()!;
  if (lt < 0) return name;
  let depth = 0, n = 1;
  for (const ch of t.slice(lt + 1, t.lastIndexOf('>'))) { if (ch === '<' || ch === '[') depth++; else if (ch === '>' || ch === ']') depth--; else if (ch === ',' && depth === 0) n++; }
  return name + '`' + n;
}

/** Opens a session. Every write is checked to lie inside the work area (scope) first. */
export async function open(url: string) {
  const c: any = new ResoniteLinkClient({ url }); await c.connect();
  const scopeIds = new Set<string>(); let scopeRoot: string | null = null;
  const send = async (m: any) => {
    const r = await c.sendMessage({ messageId: crypto.randomUUID(), ...m });
    if (!r.success) throw new Error(JSON.stringify(m).slice(0, 300) + ' -> ' + String(JSON.stringify(r.errorInfo)).slice(0, 300));
    return r;
  };
  const getSlot = async (id: string, depth = 0, comps = true) => (await c.getSlot({ slotId: id, depth, includeComponentData: comps })).data;
  const guard = (id: string) => { if (!scopeRoot) throw new Error('ABORT: call scope() first'); if (!scopeIds.has(id)) throw new Error('ABORT: ' + id + ' is outside the work area'); };

  const api = {
    send, getSlot,
    /** Set the work area: a slot id; everything under it may be edited, nothing else. Returns the tree. */
    async scope(rootId: string) {
      const t = await getSlot(rootId, -1, false); scopeRoot = rootId; scopeIds.clear();
      const walk = (s: any) => { scopeIds.add(s.id); (s.children || []).forEach(walk); }; walk(t); return t;
    },
    /** Add a child slot (no custom IDs: the game assigns them). */
    async child(parent: string, name: string, pos: V3 = { x: 0, y: 0, z: 0 }, extra: any = {}) {
      guard(parent);
      const before = new Set(((await getSlot(parent, 1, false)).children || []).map((x: any) => x.id));
      await send({ $type: 'addSlot', data: { parent: { targetId: parent }, name: { value: name }, position: { value: pos }, isActive: { value: true }, ...extra } });
      const id = (await getSlot(parent, 1, false)).children.find((x: any) => !before.has(x.id)).id as string;
      scopeIds.add(id); return id;
    },
    /** Add a component, return it with its members (ids of each field included). */
    async add(slot: string, type: string, members: any = {}) {
      guard(slot);
      const had = new Set(((await getSlot(slot)).components || []).map((x: any) => x.id));
      await send({ $type: 'addComponent', containerSlotId: slot, data: { componentType: type, members } });
      const fresh = (await getSlot(slot)).components.filter((x: any) => !had.has(x.id));
      return (fresh.find((x: any) => !x.componentType.includes('+Proxy')) ?? fresh[0]) as any;
    },
    /** One node = one slot, named as the game would name it. opts.scale: 1 / parent world scale. */
    async node(parent: string, type: string, members: any = {}, opts: { pos?: V3, rotation?: Q, scale?: number } = {}) {
      const extra: any = {};
      if (opts.rotation) extra.rotation = { value: opts.rotation };
      if (opts.scale) extra.scale = { value: { x: opts.scale, y: opts.scale, z: opts.scale } };
      const slot = await api.child(parent, slotNameFor(type), opts.pos, extra);
      const comp = await api.add(slot, type, members);
      return { slot, id: comp.id as string, comp };
    },
    /** Set inputs on a node: wire(node.id, { A: R(other.id), B: R(outputMemberId) }). */
    async wire(compId: string, members: any) { await send({ $type: 'updateComponent', data: { id: compId, members } }); },
    /** Scripted nodes must be switched off and on once to start working. */
    async reinit(slotIds: string[]) {
      for (const s of slotIds) { guard(s); await send({ $type: 'updateSlot', data: { id: s, isActive: { value: false } } }); }
      await sleep(200);
      for (const s of slotIds) await send({ $type: 'updateSlot', data: { id: s, isActive: { value: true } } });
    },
    close() { c.disconnect(); },
  };
  return api;
}

// Finds the worlds on this PC that have ResoniteLink switched on.
// Resonite announces each one on UDP 12512 about every 10 seconds, so nothing needs to be typed in.
import { createSocket } from 'node:dgram';
import { networkInterfaces } from 'node:os';

export interface Link { id: string, name: string, port: number }

/** Listens for one full round of announcements, or twice as long if nothing is heard. */
export function findLinks({ round = 11000, udpPort = 12512 } = {}): Promise<Link[]> {
  return new Promise(done => {
    const found = new Map<string, Link>();
    const socket = createSocket({ type: 'udp4', reuseAddr: true });
    let over = false;
    const finish = () => { if (over) return; over = true; clearTimeout(first); clearTimeout(last); try { socket.close(); } catch { /* already closed */ } done([...found.values()]); };
    const first = setTimeout(() => { if (found.size) finish(); }, round), last = setTimeout(finish, round * 2);
    socket.on('error', finish);
    socket.on('message', (data, from) => {
      // other PCs on the network announce their worlds too: only this PC's count
      const own = from.address.startsWith('127.') || Object.values(networkInterfaces()).flat().some(a => a?.address === from.address);
      if (!own) return;
      let m: any; try { m = JSON.parse(data.toString('utf8')); } catch { return; }
      const get = (k: string) => Object.entries(m ?? {}).find(([n]) => n.toLowerCase() === k)?.[1];
      const id = get('sessionid'), port = get('linkport');
      if (typeof id !== 'string' || !id || !Number.isInteger(port)) return;
      if ((port as number) < 1 || (port as number) > 65535) found.delete(id); // -1: just switched off
      else found.set(id, { id, name: String(get('sessionname') ?? ''), port: port as number });
    });
    socket.bind(udpPort);
  });
}

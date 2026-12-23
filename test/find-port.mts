// Checks the port finder with made-up announcements: npm test
import { findLinks } from '../find-port.mts';
import { createSocket } from 'node:dgram';
const run = async (what: string, udpPort: number, msgs: any[], want: string) => {
  const s = createSocket('udp4'); const p = findLinks({ round: 1200, udpPort });
  setTimeout(() => msgs.forEach((m, i) => setTimeout(() => s.send(typeof m === 'string' ? m : JSON.stringify(m), udpPort, '127.0.0.1'), i * 60)), 300);
  const got = (await p).map(l => l.name + ':' + l.port).join(','); s.close(); if (got !== want) process.exitCode = 1; console.log(got === want ? 'ok  ' : 'FAIL', what, '->', got || '(none)');
};
const A = { sessionId: 'a', sessionName: 'World A', linkPort: 5001 }, B = { sessionID: 'b', sessionName: 'World B', linkPort: 5002 };
await Promise.all([
  run('one world', 22501, [A, A], 'World A:5001'), run('two worlds', 22502, [A, B], 'World A:5001,World B:5002'),
  run('switched off again', 22503, [A, { ...A, linkPort: -1 }], ''), run('port changed', 22504, [A, { ...A, linkPort: 5009 }], 'World A:5009'),
  run('junk ignored', 22505, ['nonsense', 'null', { sessionId: 'x' }, { ...A, linkPort: '5' }, B], 'World B:5002'), run('nothing', 22506, [], '')]);

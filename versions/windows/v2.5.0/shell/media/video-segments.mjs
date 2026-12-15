import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import path from 'node:path';

export function segmentLayout(root, segmentSeconds, totalSeconds) {
  const prefix = randomUUID().slice(0, -5);
  const count = Math.ceil(totalSeconds / segmentSeconds) + 2;
  const ids = Array.from({length:count}, (_, index) => prefix + String(index).padStart(5, '0'));
  return {
    ids,
    pattern:path.join(root.replaceAll('%','%%'), prefix + '%05d', 'video.mp4'),
    list:path.join(root, '.segments-' + ids[0] + '.csv')
  };
}

export function readCompletedSegments(filename) {
  let csv;
  try { csv = readFileSync(filename, 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  // The muxer writes one row when it closes each file. Ignore its in-flight row.
  const closed = csv.slice(0, csv.lastIndexOf('\n') + 1);
  const spans = [];
  for (const line of closed.trim().split(/\r?\n/)) {
    if (!line) continue;
    const match = /^"?video\.mp4"?,(\d+(?:\.\d+)?),(\d+(?:\.\d+)?)$/.exec(line);
    if (!match) throw new Error('录像分片时间记录无效。');
    const start = Number(match[1]), end = Number(match[2]);
    if (end < start || (spans.length && start < spans.at(-1).end - 0.1)) throw new Error('录像分片时间顺序无效。');
    spans.push({start,end});
  }
  return spans;
}

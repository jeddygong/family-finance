import { promisify } from 'node:util';
import { inflate } from 'node:zlib';
import { check } from '../../../provider';

const inflateAsync = promisify(inflate);

export interface PdfItem {
  x: number;
  y: number;
  text: string;
}
type Token = { type: 'op' | 'name'; val: string } | { type: 'num'; val: number } |
  { type: 'str'; buf: Buffer } | { type: 'arr'; val: Token[] };
interface Font {
  cmap: Map<number, string>;
  twoByte: boolean;
}

function decodeUtf16BeHex(hex: string) {
  let out = '';
  for (let i = 0; i + 3 < hex.length; i += 4) {
    out += String.fromCharCode(parseInt(hex.slice(i, i + 4), 16));
  }
  return out;
}

function parseToUnicodeCMap(cmapText: string) {
  check(cmapText.length <= 256 * 1024 && (cmapText.match(/beginbf(?:char|range)/g)?.length ?? 0) <= 128);
  const cmap = new Map<number, string>();
  let glyphs = 0;
  for (const bm of cmapText.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const p of bm[1]!.matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) {
      check(++glyphs <= 32768 && p[1]!.length <= 4 && p[2]!.length <= 16);
      cmap.set(parseInt(p[1]!, 16), decodeUtf16BeHex(p[2]!));
    }
  }
  for (const rm of cmapText.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const r of rm[1]!.matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(?:<([0-9a-fA-F]+)>|\[([^\]]+)\])/g)) {
      const lo = parseInt(r[1]!, 16);
      const hi = parseInt(r[2]!, 16);
      check(hi >= lo && hi < 65536 && (glyphs += hi - lo + 1) <= 32768);
      if (r[3]) {
        let dst = parseInt(r[3], 16);
        for (let c = lo; c <= hi; c++, dst++) cmap.set(c, String.fromCodePoint(dst));
      } else if (r[4]) {
        const arr = [...r[4].matchAll(/<([0-9a-fA-F]+)>/g)].map((x) => decodeUtf16BeHex(x[1]!));
        check(arr.every(text => text.length <= 4));
        for (let c = lo; c <= hi && c - lo < arr.length; c++) cmap.set(c, arr[c - lo]!);
      }
    }
  }
  return cmap;
}

function tokenizePdfContent(s: string) {
  const tokens: Token[] = [];
  let i = 0;
  const n = s.length;
  const isWs = (c: number) => c === 0 || c === 9 || c === 10 || c === 12 || c === 13 || c === 32;
  const isDelim = (c: number) =>
    c === 40 || c === 41 || c === 60 || c === 62 || c === 91 || c === 93 || c === 123 || c === 125 || c === 47 || c === 37;

  while (i < n) {
    check(tokens.length < 50000);
    const c = s.charCodeAt(i);
    if (isWs(c)) { i++; continue; }
    if (c === 37) {
      while (i < n && s.charCodeAt(i) !== 10 && s.charCodeAt(i) !== 13) i++;
      continue;
    }
    if (c === 40) {
      i++;
      let depth = 1;
      const bytes = [];
      while (i < n && depth > 0) {
        const ch = s.charCodeAt(i);
        if (ch === 92) {
          i++;
          if (i >= n) break;
          const esc = s.charCodeAt(i);
          if (esc === 110) { bytes.push(10); i++; }
          else if (esc === 114) { bytes.push(13); i++; }
          else if (esc === 116) { bytes.push(9); i++; }
          else if (esc === 98) { bytes.push(8); i++; }
          else if (esc === 102) { bytes.push(12); i++; }
          else if (esc >= 48 && esc <= 55) {
            let oct = s[i++]!;
            if (i < n && s.charCodeAt(i) >= 48 && s.charCodeAt(i) <= 55) oct += s[i++];
            if (i < n && s.charCodeAt(i) >= 48 && s.charCodeAt(i) <= 55) oct += s[i++];
            bytes.push(parseInt(oct, 8) & 0xff);
          } else if (esc === 13) {
            i++;
            if (i < n && s.charCodeAt(i) === 10) i++;
          } else if (esc === 10) {
            i++;
          } else {
            bytes.push(esc);
            i++;
          }
        } else if (ch === 40) {
          depth++; bytes.push(ch); i++;
        } else if (ch === 41) {
          depth--; if (depth > 0) bytes.push(ch); i++;
        } else {
          bytes.push(ch); i++;
        }
      }
      tokens.push({ type: 'str', buf: Buffer.from(bytes) });
    } else if (c === 60 && s.charCodeAt(i + 1) !== 60) {
      i++;
      let hex = '';
      while (i < n && s.charCodeAt(i) !== 62) {
        const hc = s[i++]!;
        if (/[0-9a-fA-F]/.test(hc)) hex += hc;
      }
      i++;
      if (hex.length % 2 === 1) hex += '0';
      tokens.push({ type: 'str', buf: Buffer.from(hex, 'hex') });
    } else if (c === 60 && s.charCodeAt(i + 1) === 60) {
      tokens.push({ type: 'op', val: '<<' }); i += 2;
    } else if (c === 62 && s.charCodeAt(i + 1) === 62) {
      tokens.push({ type: 'op', val: '>>' }); i += 2;
    } else if (c === 91) {
      tokens.push({ type: 'op', val: '[' }); i++;
    } else if (c === 93) {
      tokens.push({ type: 'op', val: ']' }); i++;
    } else if (c === 47) {
      i++;
      let name = '';
      while (i < n && !isWs(s.charCodeAt(i)) && !isDelim(s.charCodeAt(i))) name += s[i++];
      tokens.push({ type: 'name', val: name });
    } else {
      let word = '';
      while (i < n && !isWs(s.charCodeAt(i)) && !isDelim(s.charCodeAt(i))) word += s[i++];
      // A stray delimiter must never leave the scanner at the same offset.
      if (!word) { i++; continue; }
      const num = Number(word);
      tokens.push(Number.isFinite(num) && word !== '' ? { type: 'num', val: num } : { type: 'op', val: word });
    }
  }
  return tokens;
}

function decodePdfBytes(buf: Buffer, fontInfo: Font | null) {
  if (!fontInfo) return buf.toString('latin1');
  const { cmap, twoByte } = fontInfo;
  if (twoByte) {
    let out = '';
    for (let i = 0; i + 1 < buf.length; i += 2) {
      out += cmap.get((buf[i]! << 8) | buf[i + 1]!) ?? '';
    }
    return out;
  }
  let out = '';
  for (const b of buf) out += cmap.get(b) ?? String.fromCharCode(b);
  return out;
}

// Parse only content and ToUnicode streams referenced by the first pages.
// Never inflate images, attachments or arbitrary indirect objects.
export async function extractPdfPagesItems(buf: Buffer, signal: AbortSignal) {
  const maxPages = 4;
  const raw = buf.toString('latin1');
  check(raw.startsWith('%PDF-'));
  const objs = new Map<number, { dict: string; start: number | null; end: number }>();
  const header = /\b(\d{1,9})\s{1,10}0\s{1,10}obj\b/g;
  for (let m; (m = header.exec(raw)); ) {
    const pos = header.lastIndex;
    const end = raw.indexOf('endobj', pos);
    if (end === -1) break;
    header.lastIndex = end + 6;
    check(objs.size < 6000);
    const obj = raw.slice(pos, end);
    const stream = /\bstream(?:\r\n|\n)/.exec(obj);
    const dict = stream ? obj.slice(0, stream.index) : obj;
    if (dict.length > 64 * 1024) continue;
    const start = stream && pos + stream.index + stream[0].length;
    objs.set(Number(m[1]), { dict, start, end });
  }
  let remaining = 3 * 1024 * 1024;
  const streams = new Map<number, string>();
  async function textStream(id: number) {
    signal.throwIfAborted();
    const obj = objs.get(id);
    if (!obj?.start) return '';
    const cached = streams.get(id);
    if (cached !== undefined) return cached;
    const { start, end, dict } = obj;
    const streamEnd = raw.indexOf('endstream', start);
    check(streamEnd >= start && streamEnd < end && remaining > 0 && streams.size < 64);
    const src = buf.subarray(start, streamEnd);
    const maxOutputLength = Math.min(remaining, 768 * 1024);
    const bytes = /\/FlateDecode\b/.test(dict) ? await inflateAsync(src, { maxOutputLength }) : src;
    signal.throwIfAborted();
    check(bytes.length <= maxOutputLength);
    remaining -= bytes.length;
    const text = bytes.toString('latin1');
    streams.set(id, text);
    return text;
  }
  const fonts = new Map<number, Font | null>();
  const pages: PdfItem[][] = [];
  let visited = 0;
  for (const obj of objs.values()) {
    if (!/\/Type\s*\/Page\b/.test(obj.dict)) continue;
    if (++visited > maxPages) break;
    const cm = obj.dict.match(/\/Contents\s+(?:(\d+)\s+0\s+R|\[([^\]]+)\])/);
    if (!cm) continue;
    const contentIds = cm[1]
      ? [Number(cm[1])]
      : [...cm[2]!.matchAll(/(\d+)\s+0\s+R/g)].map((x) => Number(x[1]!));
    check(contentIds.length <= 24);
    let contentStr = '';
    for (const id of contentIds) {
      contentStr += await textStream(id) + '\n';
      check(contentStr.length <= 768 * 1024);
    }
    if (!contentStr) continue;

    let resStr = obj.dict;
    const rm = obj.dict.match(/\/Resources\s+(\d+)\s+0\s+R/);
    if (rm) resStr = objs.get(Number(rm[1]))?.dict ?? resStr;
    const fmRef = resStr.match(/\/Font\s+(\d+)\s+0\s+R/);
    if (fmRef) resStr += ' ' + (objs.get(Number(fmRef[1]))?.dict ?? '');

    const fontMap = new Map<string, Font | null>();
    for (const fm of resStr.matchAll(/\/(F\d+)\s+(\d+)\s+0\s+R/g)) {
      const id = Number(fm[2]);
      if (!fonts.has(id)) {
        check(fonts.size < 32);
        const dict = objs.get(id)?.dict ?? '';
        const tu = dict.match(/\/ToUnicode\s+(\d+)\s+0\s+R/);
        const cmap = tu && await textStream(Number(tu[1]));
        fonts.set(id, cmap ? { cmap: parseToUnicodeCMap(cmap), twoByte: /Identity-H/.test(dict) } : null);
      }
      fontMap.set(fm[1]!, fonts.get(id) ?? null);
    }

    const items = textItems(contentStr, fontMap);
    pages.push(items);
    if (pages.length >= maxPages) break;
  }
  return pages;
}

function textItems(contentStr: string, fontMap: Map<string, Font | null>) {
  const toks = tokenizePdfContent(contentStr);
  let curFont: Font | null = null;
  let curX = 0;
  let curY = 0;
  const args: Token[] = [];
  const items: PdfItem[] = [];
  for (const t of toks) {
    check(items.length <= 8000 && args.length <= 4096);
    if (t.type !== 'op' || t.val === '[') { args.push(t); continue; }
    if (t.val === ']') {
      const arr: Token[] = [];
      while (args.length) {
        const arg = args.pop()!;
        if (arg.type === 'op' && arg.val === '[') break;
        arr.push(arg);
      }
      args.push({ type: 'arr', val: arr.reverse() });
      continue;
    }
    const last = args.at(-1);
    const prev = args.at(-2);
    if (t.val === 'Tf' && prev?.type === 'name') {
      curFont = fontMap.get(prev.val) ?? null;
    } else if (t.val === 'Tm' && args.length >= 6 && prev?.type === 'num' && last?.type === 'num') {
      curX = prev.val;
      curY = last.val;
    } else if ((t.val === 'Td' || t.val === 'TD') && prev?.type === 'num' && last?.type === 'num') {
      curX += prev.val;
      curY += last.val;
    } else if (t.val === 'Tj' && last?.type === 'str') {
      const text = decodePdfBytes(last.buf, curFont);
      if (text) items.push({ x: curX, y: curY, text });
    } else if (t.val === 'TJ' && last?.type === 'arr') {
      let text = '';
      for (const el of last.val) {
        if (el.type === 'str') text += decodePdfBytes(el.buf, curFont);
      }
      if (text) items.push({ x: curX, y: curY, text });
    }
    args.length = 0;
  }
  items.sort((a, b) => (Math.abs(b.y - a.y) > 3 ? b.y - a.y : a.x - b.x));
  return items;
}

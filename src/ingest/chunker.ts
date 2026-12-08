export interface Chunk {
  id: string;
  docId: string;
  title: string;
  heading: string;
  text: string;
}

/**
 * Splits a Markdown document into chunks that follow its headings.
 * Paragraphs stay whole; a section longer than maxChars is split between
 * paragraphs, carrying the last short paragraph over as overlap.
 */
export function chunkMarkdown(docId: string, markdown: string, maxChars = 800): Chunk[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  let title = docId;
  let titleSet = false;
  const sections: { heading: string; paras: string[] }[] = [];
  let current = { heading: '', paras: [] as string[] };
  let buf: string[] = [];

  const flushPara = () => {
    const p = buf.join('\n').trim();
    if (p) current.paras.push(p);
    buf = [];
  };

  for (const line of lines) {
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) {
      flushPara();
      if (h[1].length === 1 && !titleSet) {
        title = h[2].trim();
        titleSet = true;
        continue;
      }
      if (current.paras.length) sections.push(current);
      current = { heading: h[2].trim(), paras: [] };
      continue;
    }
    if (line.trim() === '') flushPara();
    else buf.push(line);
  }
  flushPara();
  if (current.paras.length) sections.push(current);

  const chunks: Chunk[] = [];
  let n = 0;
  for (const s of sections) {
    let acc: string[] = [];
    let len = 0;
    const emit = () => {
      if (!acc.length) return;
      chunks.push({ id: `${docId}#${++n}`, docId, title, heading: s.heading, text: acc.join('\n\n') });
    };
    for (const p of s.paras) {
      if (len + p.length > maxChars && acc.length) {
        emit();
        const last = acc[acc.length - 1];
        acc = last.length < maxChars / 2 ? [last] : [];
        len = acc.reduce((a, b) => a + b.length, 0);
      }
      acc.push(p);
      len += p.length;
    }
    emit();
  }
  return chunks;
}

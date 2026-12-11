import { countText, splitLines } from '../document/text.js';

export function layoutDocument(sections) {
  return sections.map((section) => ({
    id: section.id,
    title: section.title,
    revision: section.revision,
    stats: countText(section.text),
    lines: splitLines(section.text)
  }));
}

function clampOffset(value, length) {
  const offset = Number.isFinite(Number(value)) ? Math.trunc(Number(value)) : 0;
  return Math.max(0, Math.min(length, offset));
}

/**
 * Apply the active candidate to the section text at the exact anchored range
 * captured when the composition started. The coordinates are offsets in the
 * committed (base) section text, so a repeated phrase elsewhere in the same
 * section is never mistaken for the anchor.
 */
export function projectCandidateText(text, candidate) {
  if (!candidate || !candidate.text) return text;
  const range = candidate.range || { start: 0, end: 0 };
  const start = clampOffset(range.start, text.length);
  const end = Math.max(start, clampOffset(range.end, text.length));
  return text.slice(0, start) + candidate.text + text.slice(end);
}

/**
 * Layout with the candidate rendered inline at its anchor. The active page's
 * lines come from the projected text; candidateMark is expressed in those
 * projected coordinates so the renderer can wrap exactly the replacement.
 */
export function candidateProjection(sections, sectionId, candidate) {
  const layout = layoutDocument(sections);
  if (!candidate || !candidate.text) return layout;
  const section = sections.find((entry) => entry.id === sectionId);
  return layout.map((page) => {
    if (page.id !== sectionId || !section) return page;
    const baseStart = clampOffset(candidate.range?.start, section.text.length);
    const projected = projectCandidateText(section.text, candidate);
    const markStart = baseStart;
    const markEnd = markStart + candidate.text.length;
    return {
      ...page,
      lines: splitLines(projected),
      candidateMark: {
        text: candidate.text,
        start: markStart,
        end: markEnd,
        baseStart,
        baseEnd: Math.max(baseStart, clampOffset(candidate.range?.end, section.text.length))
      }
    };
  });
}

// Backwards-compatible name: the candidate is now projected at its anchor
// instead of being appended after the page.
export const candidateAtEnd = candidateProjection;

export function pageCount(layout) {
  return layout.reduce((count, page) => count + Math.max(1, Math.ceil(page.lines.length / 24)), 0);
}

export function summaryFor(sections, layout) {
  return {
    revisions: Object.fromEntries(sections.map((section) => [section.id, section.revision])),
    sectionCount: sections.length,
    pageCount: pageCount(layout),
    glyphs: layout.reduce((count, page) => count + page.stats.ink, 0)
  };
}

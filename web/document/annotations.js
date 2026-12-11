import { excerpt, lineAt, rangeWithin, splitLines } from './text.js';

export const ANNOTATION_STATUS = Object.freeze({
  CURRENT: 'current',
  REVIEW: 'review',
  DRIFTED: 'drifted'
});

export const ANNOTATION_STATUS_LABELS = Object.freeze({
  [ANNOTATION_STATUS.CURRENT]: '原句相符',
  [ANNOTATION_STATUS.REVIEW]: '待复核',
  [ANNOTATION_STATUS.DRIFTED]: '原句已变'
});

function createAnnotation(section, range, note, serial) {
  return Object.freeze({
    id: 'margin-' + serial,
    section: section.id,
    revision: section.revision,
    from: range.start,
    to: range.end,
    quotation: section.text.slice(range.start, range.end),
    note,
    status: ANNOTATION_STATUS.CURRENT
  });
}

/**
 * Map an anchor range expressed in the pre-commit text onto the post-commit
 * text using the exact change span. Offsets are mapped positionally; the
 * quotation text is never searched for again, so an identical phrase at
 * another location cannot steal the anchor.
 */
export function mapRangeThroughSpan(range, span) {
  const { from, oldTo, newTo } = span;
  const delta = newTo - oldTo;
  const mapStart = (offset) => {
    if (offset <= from) return offset;
    if (offset >= oldTo) return offset + delta;
    return from;
  };
  const mapEnd = (offset) => {
    if (offset <= from) return offset;
    if (offset <= oldTo) return newTo;
    return offset + delta;
  };
  return { start: mapStart(range.start), end: mapEnd(range.end) };
}

/** True when the annotation interval overlaps the replaced span. */
export function annotationTouchedByRange(entry, span) {
  return entry.from < span.oldTo && entry.to > span.from;
}

export function annotationState(entry, location) {
  if (entry.status === ANNOTATION_STATUS.REVIEW) {
    return { status: ANNOTATION_STATUS.REVIEW, label: ANNOTATION_STATUS_LABELS[ANNOTATION_STATUS.REVIEW], warning: true };
  }
  if (location && location.matches === false) {
    return { status: ANNOTATION_STATUS.DRIFTED, label: ANNOTATION_STATUS_LABELS[ANNOTATION_STATUS.DRIFTED], warning: true };
  }
  return { status: ANNOTATION_STATUS.CURRENT, label: ANNOTATION_STATUS_LABELS[ANNOTATION_STATUS.CURRENT], warning: false };
}

export class Marginalia {
  #entries = new Map();
  #serial = 0;

  add(section, selection, value) {
    const note = String(value).trim();
    const range = rangeWithin(section.text, selection.start, selection.end);
    if (!note || range.start === range.end) return null;
    const entry = createAnnotation(section, range, note.slice(0, 160), ++this.#serial);
    this.#entries.set(entry.id, entry);
    return entry;
  }

  remove(id) {
    return this.#entries.delete(id);
  }

  forSection(id) {
    return [...this.#entries.values()].filter((entry) => entry.section === id);
  }

  /**
   * Advance every annotation of the committed section through one manuscript
   * change. Anchors are remapped by coordinates; annotations overlapping the
   * edited span are flagged 待复核 even when their quotation still occurs
   * elsewhere in the text.
   */
  syncChange(change) {
    if (!change?.span || !change.current?.id) return 0;
    const sectionId = change.current.id;
    const text = change.current.text;
    const { span } = change;
    let updated = 0;
    for (const [id, entry] of this.#entries) {
      if (entry.section !== sectionId) continue;
      const mapped = mapRangeThroughSpan({ start: entry.from, end: entry.to }, span);
      const matches = text.slice(mapped.start, mapped.end) === entry.quotation;
      const touched = annotationTouchedByRange(entry, span);
      const status = touched || !matches
        ? ANNOTATION_STATUS.REVIEW
        : ANNOTATION_STATUS.CURRENT;
      this.#entries.set(id, Object.freeze({
        ...entry,
        from: mapped.start,
        to: mapped.end,
        revision: change.current.revision,
        status,
        matches
      }));
      updated += 1;
    }
    return updated;
  }

  locate(entry, section) {
    if (entry.section !== section.id) return null;
    const range = rangeWithin(section.text, entry.from, entry.to);
    const where = lineAt(splitLines(section.text), range.start);
    const location = {
      ...range,
      line: where.index + 1,
      preview: excerpt(section.text, range.start, range.end),
      matches: section.text.slice(range.start, range.end) === entry.quotation
    };
    return { ...location, ...annotationState(entry, location) };
  }

  evidence(manuscript) {
    return [...this.#entries.values()].map((entry) => {
      const section = manuscript.find(entry.section);
      const location = this.locate(entry, section);
      return {
        ...entry,
        status: location.status,
        statusLabel: location.label,
        reviewRequired: location.status === ANNOTATION_STATUS.REVIEW,
        line: location.line,
        locator: {
          start: location.start,
          end: location.end,
          direction: location.direction
        },
        preview: location.preview,
        matches: location.matches
      };
    });
  }
}

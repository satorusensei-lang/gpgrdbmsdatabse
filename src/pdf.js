'use strict';

/**
 * Minimal PDF writer (PDF 1.4) — no external dependencies.
 *
 * Produces professional printable reports: shaded table headers, zebra rows,
 * ruled separators, page numbers and a repeated report header/footer.
 * Only the built-in Helvetica fonts are used, so reports stay small and render
 * identically in every PDF viewer.
 */

const A4 = { width: 595.28, height: 841.89 };

const FONTS = {
  regular: '/F1',
  bold: '/F2',
};

const COLORS = {
  ink: [0.125, 0.169, 0.235],       // #202B3C
  navy: [0.078, 0.169, 0.290],      // #142B4A
  blue: [0.204, 0.470, 0.831],      // #3478D4
  muted: [0.373, 0.424, 0.486],     // #5F6B7C
  line: [0.898, 0.918, 0.945],      // #E5EAF1
  head: [0.933, 0.949, 0.976],      // #EEF2F7
  zebra: [0.976, 0.980, 0.988],     // #F9FAFC
  white: [1, 1, 1],
};

/** Replaces characters outside WinAnsi so text never breaks the stream. */
function sanitize(text) {
  return String(text ?? '')
    .replace(/[–—]/g, '-')
    .replace(/[·•]/g, '.')
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[→]/g, '->')
    .replace(/[^\x20-\x7E]/g, '');
}

function escapeText(text) {
  return sanitize(text)
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

class PdfBuilder {
  constructor(options = {}) {
    const { width = A4.width, height = A4.height } = options;
    this.width = width;
    this.height = height;
    this.margin = options.margin ?? 42;
    this.pages = [];
    this.newPage();
  }

  newPage() {
    this.page = { ops: [] };
    this.pages.push(this.page);
    this.y = this.margin;
    return this.page;
  }

  /** Converts top-left origin coordinates to PDF bottom-left. */
  toPdfY(y) {
    return this.height - y;
  }

  text(value, { x, y = this.y, size = 10, font = 'regular', color = COLORS.ink } = {}) {
    const content = escapeText(value);
    if (!content) return;
    this.page.ops.push(
      `BT ${FONTS[font]} ${size} Tf ${color.map((c) => c.toFixed(3)).join(' ')} rg `
      + `1 0 0 1 ${x.toFixed(2)} ${this.toPdfY(y).toFixed(2)} Tm (${content}) Tj ET`,
    );
    return this;
  }

  line(x1, y1, x2, y2, { width = 0.6, color = COLORS.line } = {}) {
    this.page.ops.push(
      `${width.toFixed(2)} w ${color.map((c) => c.toFixed(3)).join(' ')} RG `
      + `${x1.toFixed(2)} ${this.toPdfY(y1).toFixed(2)} m ${x2.toFixed(2)} ${this.toPdfY(y2).toFixed(2)} l S`,
    );
    return this;
  }

  rect(x, y, w, h, { fill = COLORS.head, stroke = null } = {}) {
    const paint = fill ? `${fill.map((c) => c.toFixed(3)).join(' ')} rg ` : '';
    const border = stroke ? `${stroke.map((c) => c.toFixed(3)).join(' ')} RG ` : '';
    this.page.ops.push(`${paint}${border}${x.toFixed(2)} ${this.toPdfY(y + h).toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re ${fill ? 'f' : 'S'}`);
    return this;
  }

  ensure(spaceNeeded) {
    if (this.y + spaceNeeded > this.height - this.margin - 24) {
      this.newPage();
      return true;
    }
    return false;
  }

  /**
   * Renders a table with a shaded header, zebra rows and column alignment.
   * Automatically breaks across pages and repeats the header row.
   */
  table({ columns, rows, rowHeight = 16, headerHeight = 20, fontSize = 8.5, headerFontSize = 8 }) {
    const totalWidth = columns.reduce((sum, column) => sum + column.width, 0);
    const x0 = this.margin;

    const drawHeader = () => {
      this.rect(x0, this.y, totalWidth, headerHeight, { fill: COLORS.head });
      let cursor = x0;
      for (const column of columns) {
        const align = column.align || 'left';
        let tx = cursor + 6;
        if (align === 'center') tx = cursor + column.width / 2 - (sanitize(column.label).length * headerFontSize * 0.28) / 2;
        if (align === 'right') tx = cursor + column.width - 6 - sanitize(column.label).length * headerFontSize * 0.55;
        this.text(column.label, { x: tx, y: this.y + 13.5, size: headerFontSize, font: 'bold', color: COLORS.navy });
        cursor += column.width;
      }
      this.line(x0, this.y + headerHeight, x0 + totalWidth, this.y + headerHeight, { width: 0.8, color: COLORS.blue });
      this.y += headerHeight;
    };

    const drawRow = (row, index) => {
      if (index % 2 === 1) this.rect(x0, this.y, totalWidth, rowHeight, { fill: COLORS.zebra });
      let cursor = x0;
      row.forEach((cell, cellIndex) => {
        const column = columns[cellIndex];
        const align = column.align || 'left';
        const label = sanitize(cell);
        let tx = cursor + 6;
        if (align === 'center') tx = cursor + column.width / 2 - (label.length * fontSize * 0.28) / 2;
        if (align === 'right') tx = cursor + column.width - 6 - label.length * fontSize * 0.55;
        this.text(label, { x: tx, y: this.y + rowHeight - 5, size: fontSize, color: COLORS.ink });
        cursor += column.width;
      });
      this.line(x0, this.y + rowHeight, x0 + totalWidth, this.y + rowHeight, { width: 0.4, color: COLORS.line });
      this.y += rowHeight;
    };

    this.ensure(headerHeight + rowHeight * 3);
    drawHeader();

    rows.forEach((row, index) => {
      if (this.ensure(rowHeight)) drawHeader();
      drawRow(row, index);
    });

    this.y += 6;
    return this;
  }

  /** Builds the PDF file buffer. */
  build(meta = {}) {
    const objects = [];
    const add = (body) => {
      objects.push(body);
      return objects.length; // object number (1-based)
    };

    const fontRegular = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    const fontBold = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');

    const pageObjectNumbers = [];
    for (let index = 0; index < this.pages.length; index += 1) {
      const pageNumber = index + 1;
      const isLast = pageNumber === this.pages.length;

      const header = meta.header || [];
      const footer = meta.footer || [];

      // Repeated report header
      let cursor = this.margin;
      for (const item of header) {
        const size = item.size || (item.font === 'bold' ? 13 : 9.5);
        this.pages[index].ops.push(
          `BT ${FONTS[item.font || 'regular']} ${size} Tf ${(item.color || COLORS.navy).map((c) => c.toFixed(3)).join(' ')} rg `
          + `1 0 0 1 ${(this.margin).toFixed(2)} ${this.toPdfY(cursor + size).toFixed(2)} Tm (${escapeText(item.text)}) Tj ET`,
        );
        cursor += size + 4.5;
      }
      if (header.length > 0) {
        this.pages[index].ops.push(
          `0.9 w ${COLORS.blue.map((c) => c.toFixed(3)).join(' ')} RG `
          + `${this.margin.toFixed(2)} ${this.toPdfY(cursor + 2).toFixed(2)} m `
          + `${(this.width - this.margin).toFixed(2)} ${this.toPdfY(cursor + 2).toFixed(2)} l S`,
        );
        cursor += 10;
      }

      // Page footer
      const footerY = this.height - this.margin + 18;
      footer.forEach((item, footerIndex) => {
        this.pages[index].ops.push(
          `BT ${FONTS[item.font || 'regular']} ${item.size || 8} Tf ${(item.color || COLORS.muted).map((c) => c.toFixed(3)).join(' ')} rg `
          + `1 0 0 1 ${(this.margin).toFixed(2)} ${this.toPdfY(footerY + footerIndex * 11).toFixed(2)} Tm (${escapeText(item.text)}) Tj ET`,
        );
      });
      const pageLabel = `Page ${pageNumber} of ${this.pages.length}`;
      this.pages[index].ops.push(
        `BT ${FONTS.regular} 8 Tf ${COLORS.muted.map((c) => c.toFixed(3)).join(' ')} rg `
        + `1 0 0 1 ${(this.width - this.margin - 90).toFixed(2)} ${this.toPdfY(footerY).toFixed(2)} Tm (${escapeText(pageLabel)}) Tj ET`,
      );

      const stream = this.pages[index].ops.join('\n');
      const content = add(`<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`);
      const page = add(
        `<< /Type /Page /Parent 0 0 R /MediaBox [0 0 ${this.width} ${this.height}] `
        + `/Resources << /Font << /F1 ${fontRegular} 0 R /F2 ${fontBold} 0 R >> >> `
        + `/Contents ${content} 0 R >>`,
      );
      pageObjectNumbers.push(page);
      void isLast;
    }

    const pagesObject = add(
      `<< /Type /Pages /Kids [${pageObjectNumbers.map((number) => `${number} 0 R`).join(' ')}] /Count ${pageObjectNumbers.length} >>`,
    );

    const info = add(
      `<< /Title (${escapeText(meta.title || 'GPG Student Database report')}) `
      + `/Author (${escapeText(meta.author || 'Government Polytechnic Gandhinagar')}) `
      + `/Producer (GPG Student Database) >>`,
    );

    const catalog = add(`<< /Type /Catalog /Pages ${pagesObject} 0 R >>`);

    let pdf = '%PDF-1.4\n';
    const offsets = [];
    for (let index = 0; index < objects.length; index += 1) {
      offsets.push(Buffer.byteLength(pdf, 'latin1'));
      pdf += `${index + 1} 0 obj\n${objects[index]}\nendobj\n`;
    }

    const xrefStart = Buffer.byteLength(pdf, 'latin1');
    pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    for (const offset of offsets) {
      pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
    }
    pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;

    return Buffer.from(pdf, 'latin1');
  }
}

module.exports = { PdfBuilder, A4, COLORS };
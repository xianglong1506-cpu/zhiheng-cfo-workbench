import zlib from 'node:zlib';

// -------- Pure Node.js ZIP Reader & Writer (Store=0 & Deflate=8) --------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function readZip(buf) {
  // Locate End of Central Directory (EOCD)
  let eocdOffset = -1;
  const minOff = Math.max(0, buf.length - 65558);
  for (let i = buf.length - 22; i >= minOff; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) throw new Error('无效的 ZIP/XLSX 文件：未找到目录结束标志');

  const cdEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  const entries = new Map();

  let pos = cdOffset;
  for (let idx = 0; idx < cdEntries; idx++) {
    if (pos + 46 > buf.length || buf.readUInt32LE(pos) !== 0x02014b50) break;
    const method = buf.readUInt16LE(pos + 10);
    const compSize = buf.readUInt32LE(pos + 20);
    const fnameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localOff = buf.readUInt32LE(pos + 42);
    const name = buf.subarray(pos + 46, pos + 46 + fnameLen).toString('utf8');
    pos += 46 + fnameLen + extraLen + commentLen;

    if (localOff + 30 <= buf.length && buf.readUInt32LE(localOff) === 0x04034b50) {
      const lFnameLen = buf.readUInt16LE(localOff + 26);
      const lExtraLen = buf.readUInt16LE(localOff + 28);
      const dataStart = localOff + 30 + lFnameLen + lExtraLen;
      const compData = buf.subarray(dataStart, dataStart + compSize);
      let raw;
      if (method === 0) raw = Buffer.from(compData);
      else if (method === 8) raw = zlib.inflateRawSync(compData);
      else throw new Error(`不支持的 ZIP 压缩方式: ${method}`);
      entries.set(name, raw);
    }
  }
  return entries;
}

export function writeZip(files) {
  // files: Array<{ name: string, data: Buffer | string }>
  const localParts = [];
  const cdParts = [];
  let offset = 0;

  for (const f of files) {
    const nameBuf = Buffer.from(f.name, 'utf8');
    const raw = Buffer.isBuffer(f.data) ? f.data : Buffer.from(f.data, 'utf8');
    const comp = zlib.deflateRawSync(raw);
    const crc = crc32(raw);

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4); // version needed
    lh.writeUInt16LE(0x0800, 6); // UTF-8 flag
    lh.writeUInt16LE(8, 8); // deflate
    lh.writeUInt16LE(0, 10);
    lh.writeUInt16LE(0x5421, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(comp.length, 18);
    lh.writeUInt32LE(raw.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);

    localParts.push(lh, nameBuf, comp);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(8, 10);
    ch.writeUInt16LE(0, 12);
    ch.writeUInt16LE(0x5421, 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(comp.length, 20);
    ch.writeUInt32LE(raw.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt16LE(0, 30);
    ch.writeUInt16LE(0, 32);
    ch.writeUInt16LE(0, 34);
    ch.writeUInt16LE(0, 36);
    ch.writeUInt32LE(0, 38);
    ch.writeUInt32LE(offset, 42);

    cdParts.push(ch, nameBuf);
    offset += lh.length + nameBuf.length + comp.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

// -------- XML Helpers --------

function decodeXmlEntities(s) {
  if (!s) return '';
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)));
}

function escapeXml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function colRefToIndex(ref) {
  const m = /^[A-Za-z]+/.exec(ref || '');
  if (!m) return -1;
  const letters = m[0].toUpperCase();
  let idx = 0;
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return idx - 1;
}

function indexToColRef(idx) {
  let n = idx + 1;
  let out = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    out = String.fromCharCode(65 + r) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

export function excelSerialToDate(num) {
  const n = Number(num);
  if (!Number.isFinite(n) || n < 20000 || n > 80000) return String(num);
  // Excel epoch 1899-12-30 UTC
  const ms = Math.round((n - 25569) * 86400 * 1000);
  const d = new Date(ms);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function parseXlsx(buf) {
  const entries = readZip(buf);

  // Parse sharedStrings.xml
  const ss = [];
  const ssRaw = entries.get('xl/sharedStrings.xml');
  if (ssRaw) {
    const xml = ssRaw.toString('utf8');
    const siRe = /<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/g;
    let m;
    while ((m = siRe.exec(xml)) !== null) {
      const inner = m[1];
      let text = '';
      const tRe = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g;
      let tm;
      while ((tm = tRe.exec(inner)) !== null) {
        text += decodeXmlEntities(tm[1]);
      }
      ss.push(text);
    }
  }

  // Locate sheets
  const sheetPaths = [];
  const wbRaw = entries.get('xl/workbook.xml');
  const relsRaw = entries.get('xl/_rels/workbook.xml.rels');
  if (wbRaw && relsRaw) {
    const relsXml = relsRaw.toString('utf8');
    const relMap = new Map();
    const relRe = /<Relationship\b[^>]*\bId="([^"]+)"[^>]*\bTarget="([^"]+)"/g;
    let rm;
    while ((rm = relRe.exec(relsXml)) !== null) {
      let target = rm[2].replace(/^\/+/, '');
      if (!target.startsWith('xl/')) target = 'xl/' + target;
      relMap.set(rm[1], target);
    }
    const wbXml = wbRaw.toString('utf8');
    const shRe = /<sheet\b[^>]*\bname="([^"]*)"[^>]*\br:id="([^"]+)"/g;
    let sm;
    while ((sm = shRe.exec(wbXml)) !== null) {
      const target = relMap.get(sm[2]);
      if (target && entries.has(target)) {
        sheetPaths.push({ name: decodeXmlEntities(sm[1]), path: target });
      }
    }
  }
  if (sheetPaths.length === 0) {
    for (const k of [...entries.keys()].sort()) {
      if (k.startsWith('xl/worksheets/sheet') && k.endsWith('.xml')) {
        sheetPaths.push({ name: k, path: k });
      }
    }
  }
  if (sheetPaths.length === 0) throw new Error('XLSX 中未找到任何工作表');

  const sheets = [];
  for (const sp of sheetPaths) {
    const xml = entries.get(sp.path).toString('utf8');
    const rows = [];
    const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
    let rm;
    while ((rm = rowRe.exec(xml)) !== null) {
      const rowXml = rm[1];
      const cellMap = new Map();
      let maxCol = -1;
      let autoCol = 0;

      // Match both self-closing <c .../> and <c ...>...</c>
      const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
      let cm;
      while ((cm = cellRe.exec(rowXml)) !== null) {
        const attrs = cm[1];
        const body = cm[2] || '';
        const refMatch = /\br="([^"]+)"/.exec(attrs);
        const ci = refMatch ? colRefToIndex(refMatch[1]) : autoCol;
        autoCol = ci + 1;
        if (ci < 0) continue;
        if (ci > maxCol) maxCol = ci;

        const tMatch = /\bt="([^"]+)"/.exec(attrs);
        const t = tMatch ? tMatch[1] : '';
        let val = '';

        if (t === 'inlineStr') {
          const tRe = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g;
          let tm;
          while ((tm = tRe.exec(body)) !== null) val += decodeXmlEntities(tm[1]);
        } else {
          const vMatch = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(body);
          if (vMatch) {
            const rawV = decodeXmlEntities(vMatch[1]);
            if (t === 's') {
              val = ss[Number(rawV)] ?? '';
            } else if (t === 'b') {
              val = rawV === '1' ? 'TRUE' : 'FALSE';
            } else {
              val = rawV;
            }
          }
        }
        cellMap.set(ci, val);
      }

      if (maxCol >= 0) {
        const arr = new Array(maxCol + 1).fill('');
        for (const [ci, val] of cellMap.entries()) arr[ci] = val;
        if (arr.some((x) => String(x).trim() !== '')) rows.push(arr);
      }
    }
    sheets.push({ name: sp.name, rows });
  }

  return sheets;
}

export function parseCsv(buf) {
  let text = buf.toString('utf8');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(field.trim());
        field = '';
      } else if (ch === '\r') {
        // ignore, handle on \n
      } else if (ch === '\n') {
        row.push(field.trim());
        if (row.some((c) => c !== '')) rows.push(row);
        row = [];
        field = '';
      } else {
        field += ch;
      }
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field.trim());
    if (row.some((c) => c !== '')) rows.push(row);
  }
  return rows;
}

// -------- Native XLSX Builder (Multi-Sheet) --------

export function buildXlsx(sheets) {
  // sheets: Array<{ name: string, rows: Array<Array<string | number>> }>
  const files = [];

  const ctSheets = sheets.map((_, i) =>
    `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
  ).join('');

  files.push({
    name: '[Content_Types].xml',
    data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  ${ctSheets}
</Types>`
  });

  files.push({
    name: '_rels/.rels',
    data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`
  });

  const wbSheets = sheets.map((s, i) =>
    `<sheet name="${escapeXml(String(s.name).slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`
  ).join('');

  files.push({
    name: 'xl/workbook.xml',
    data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>${wbSheets}</sheets>
</workbook>`
  });

  const rels = sheets.map((_, i) =>
    `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`
  ).join('') + `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`;

  files.push({
    name: 'xl/_rels/workbook.xml.rels',
    data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels}</Relationships>`
  });

  files.push({
    name: 'xl/styles.xml',
    data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="2">
    <font><sz val="10"/><name val="PingFang SC"/></font>
    <font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="PingFang SC"/></font>
  </fonts>
  <fills count="3">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF162B47"/></patternFill></fill>
  </fills>
  <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="3">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
    <xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
  </cellXfs>
</styleSheet>`
  });

  sheets.forEach((sheet, si) => {
    const rowXmls = sheet.rows.map((r, ri) => {
      const cells = r.map((v, ci) => {
        const ref = `${indexToColRef(ci)}${ri + 1}`;
        if (ri === 0) {
          return `<c r="${ref}" t="inlineStr" s="1"><is><t>${escapeXml(v)}</t></is></c>`;
        }
        if (typeof v === 'number' && Number.isFinite(v)) {
          return `<c r="${ref}" s="2"><v>${v}</v></c>`;
        }
        return `<c r="${ref}" t="inlineStr"><is><t>${escapeXml(v)}</t></is></c>`;
      }).join('');
      return `<row r="${ri + 1}">${cells}</row>`;
    }).join('');

    files.push({
      name: `xl/worksheets/sheet${si + 1}.xml`,
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>${rowXmls}</sheetData>
</worksheet>`
    });
  });

  return writeZip(files);
}

// -------- Native Editable OOXML DOCX Builder (Word / Mac WPS compatible) --------

export function buildDocx({ title, subtitle, metaLines = [], sections = [] }) {
  // sections: Array<{ heading: string, paragraphs?: string[], table?: { headers: string[], rows: Array<Array<string|number>> } }>
  const pXml = (text, style = '') => {
    const pPr = style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : '';
    return `<w:p>${pPr}<w:r><w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>`;
  };

  const tblXml = ({ headers, rows }) => {
    const colCount = Math.max(1, headers.length);
    const colW = Math.floor(9000 / colCount);
    const makeCell = (text, isHeader = false, alignRight = false) => {
      const shading = isHeader ? `<w:shd w:val="clear" w:color="auto" w:fill="162B47"/>` : '';
      const color = isHeader ? `<w:color w:val="FFFFFF"/><w:b/>` : '';
      const jc = alignRight ? `<w:jc w:val="right"/>` : '';
      return `<w:tc>
        <w:tcPr><w:tcW w:w="${colW}" w:type="dxa"/>${shading}<w:tcMar><w:top w:w="80" w:type="dxa"/><w:bottom w:w="80" w:type="dxa"/><w:left w:w="100" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tcMar></w:tcPr>
        <w:p>${jc ? `<w:pPr>${jc}</w:pPr>` : ''}<w:r><w:rPr>${color}<w:sz w:val="18"/></w:rPr><w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>
      </w:tc>`;
    };
    const headerRow = `<w:tr>${headers.map((h) => makeCell(h, true, false)).join('')}</w:tr>`;
    const bodyRows = rows.map((row) =>
      `<w:tr>${row.map((val, ci) => {
        const s = String(val ?? '');
        const isNum = ci > 0 && /^-?[\d,]+(\.\d+)?%?$/.test(s.trim());
        return makeCell(s, false, isNum);
      }).join('')}</w:tr>`
    ).join('');
    return `<w:tbl>
      <w:tblPr>
        <w:tblW w:w="9000" w:type="dxa"/>
        <w:tblBorders>
          <w:top w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>
          <w:bottom w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>
          <w:insideH w:val="single" w:sz="4" w:space="0" w:color="E2E8F0"/>
          <w:left w:val="none"/><w:right w:val="none"/><w:insideV w:val="none"/>
        </w:tblBorders>
      </w:tblPr>
      ${headerRow}${bodyRows}
    </w:tbl><w:p/>`;
  };

  let body = '';
  body += pXml(title || '集团财务经营分析报告', 'Title');
  if (subtitle) body += pXml(subtitle, 'Subtitle');
  for (const m of metaLines) body += pXml(m, 'Meta');
  body += '<w:p/>';

  for (const sec of sections) {
    if (sec.heading) body += pXml(sec.heading, 'Heading1');
    for (const para of (sec.paragraphs || [])) {
      if (String(para).trim()) body += pXml(para);
    }
    if (sec.table && sec.table.headers?.length) {
      body += tblXml(sec.table);
    }
  }

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${body}
    <w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134"/>
    </w:sectPr>
  </w:body>
</w:document>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults>
    <w:rPrDefault><w:rPr>
      <w:rFonts w:ascii="PingFang SC" w:eastAsia="PingFang SC" w:hAnsi="PingFang SC"/>
      <w:sz w:val="21"/><w:color w:val="1E293B"/>
    </w:rPr></w:rPrDefault>
    <w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="320" w:lineRule="auto"/></w:pPr></w:pPrDefault>
  </w:docDefaults>
  <w:style w:type="paragraph" w:styleId="Title">
    <w:name w:val="Title"/>
    <w:pPr><w:spacing w:before="200" w:after="120"/></w:pPr>
    <w:rPr><w:b/><w:sz w:val="40"/><w:color w:val="162B47"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Subtitle">
    <w:name w:val="Subtitle"/>
    <w:rPr><w:sz w:val="24"/><w:color w:val="475569"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Meta">
    <w:name w:val="Meta"/>
    <w:rPr><w:sz w:val="19"/><w:color w:val="64748B"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading1">
    <w:name w:val="Heading 1"/>
    <w:pPr><w:spacing w:before="240" w:after="100"/><w:keepNext/></w:pPr>
    <w:rPr><w:b/><w:sz w:val="28"/><w:color w:val="1E40AF"/></w:rPr>
  </w:style>
</w:styles>`;

  return writeZip([
    {
      name: '[Content_Types].xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`
    },
    {
      name: '_rels/.rels',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`
    },
    { name: 'word/document.xml', data: documentXml },
    { name: 'word/styles.xml', data: stylesXml },
  ]);
}

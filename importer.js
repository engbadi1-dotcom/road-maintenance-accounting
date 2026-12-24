// 100% Offline Smart File Importer for Android WebView & Browser (Excel .xlsx, Word .docx, PDF .pdf, CSV/TSV)
window.RMImporter = (() => {
  function normDigits(s) {
    return String(s ?? '')
      .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660))
      .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06F0));
  }

  function normAr(s) {
    return normDigits(s)
      .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
      .replace(/[أإآ]/g, 'ا')
      .replace(/ة/g, 'ه')
      .replace(/ى/g, 'ي')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function toNum(v) {
    if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
    const cleaned = normDigits(v).replace(/[,،\s ر\.يYER]/g, '').replace(/[^\d.\-+]/g, '');
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : 0;
  }

  async function inflateBytes(raw, format) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('المتصفح لا يدعم فك ضغط ملفات Office مباشرة');
    }
    const ds = new DecompressionStream(format);
    const writer = ds.writable.getWriter();
    writer.write(raw);
    writer.close();
    return new Uint8Array(await new Response(ds.readable).arrayBuffer());
  }

  async function readZip(buffer) {
    const view = new DataView(buffer);
    const bytes = new Uint8Array(buffer);
    let eocd = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65558); i--) {
      if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd === -1) throw new Error('تنسيق ملف Office غير صالح');
    const count = view.getUint16(eocd + 10, true);
    let pos = view.getUint32(eocd + 16, true);
    const map = new Map();
    const td = new TextDecoder('utf-8');

    for (let i = 0; i < count; i++) {
      if (pos + 46 > bytes.length || view.getUint32(pos, true) !== 0x02014b50) break;
      const method = view.getUint16(pos + 10, true);
      const compSize = view.getUint32(pos + 20, true);
      const nLen = view.getUint16(pos + 28, true);
      const eLen = view.getUint16(pos + 30, true);
      const cLen = view.getUint16(pos + 32, true);
      const lOff = view.getUint32(pos + 42, true);
      const name = td.decode(bytes.subarray(pos + 46, pos + 46 + nLen));
      pos += 46 + nLen + eLen + cLen;

      const ln = view.getUint16(lOff + 26, true);
      const le = view.getUint16(lOff + 28, true);
      const raw = bytes.subarray(lOff + 30 + ln + le, lOff + 30 + ln + le + compSize);
      if (method === 0) map.set(name, td.decode(raw));
      else if (method === 8) {
        const out = await inflateBytes(raw, 'deflate-raw');
        map.set(name, td.decode(out));
      }
    }
    return map;
  }

  async function parseXlsx(buffer) {
    const zip = await readZip(buffer);
    const ss = [];
    if (zip.has('xl/sharedStrings.xml')) {
      const doc = new DOMParser().parseFromString(zip.get('xl/sharedStrings.xml'), 'application/xml');
      doc.querySelectorAll('si').forEach(si => ss.push([...si.querySelectorAll('t')].map(t => t.textContent).join('')));
    }
    const sheets = [...zip.keys()].filter(k => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k)).sort();
    let bestRows = [];
    for (const sk of sheets) {
      const doc = new DOMParser().parseFromString(zip.get(sk), 'application/xml');
      const rows = [];
      doc.querySelectorAll('sheetData > row').forEach(r => {
        const cells = {};
        r.querySelectorAll('c').forEach(c => {
          const col = (c.getAttribute('r') || '').replace(/\d+/g, '');
          let idx = 0;
          for (let i = 0; i < col.length; i++) idx = idx * 26 + (col.charCodeAt(i) - 64);
          idx -= 1;
          const t = c.getAttribute('t');
          const v = c.querySelector('v')?.textContent ?? '';
          const f = c.querySelector('f')?.textContent ?? null;
          const isEl = c.querySelector('is');
          const val = t === 's' ? (ss[Number(v)] || '') : (t === 'inlineStr' && isEl ? [...isEl.querySelectorAll('t')].map(x => x.textContent).join('') : v);
          const parts = f && /^[\s+\-*\d.]+$/.test(f.trim())
            ? (f.trim().match(/[+-]?\s*\d+(?:\.\d+)?(?:\s*\*\s*\d+(?:\.\d+)?)*?/g) && f.trim().match(/[+-]?\s*\d+(?:\.\d+)?(?:\s*\*\s*\d+(?:\.\d+)?)*/g) || []).map(term => {
                const tc = term.replace(/\s+/g, '');
                const sign = tc.startsWith('-') ? -1 : 1;
                return sign * tc.replace(/^[+-]/, '').split('*').reduce((a, b) => a * Number(b), 1);
              }).filter(n => Number.isFinite(n) && n !== 0)
            : null;
          if (val !== '' || parts) cells[idx] = { val, parts, formula: f };
        });
        if (Object.keys(cells).length) rows.push({ rNum: Number(r.getAttribute('r') || rows.length + 1), cells });
      });
      if (rows.length > bestRows.length) bestRows = rows;
    }
    return bestRows;
  }

  async function parseDocx(buffer) {
    const zip = await readZip(buffer);
    const xml = zip.get('word/document.xml');
    if (!xml) throw new Error('ملف Word غير صالح');
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const rows = [];
    doc.querySelectorAll('tr').forEach((tr, ri) => {
      const cells = {};
      tr.querySelectorAll('tc').forEach((tc, ci) => {
        const val = [...tc.querySelectorAll('t')].map(x => x.textContent).join('').trim();
        if (val) cells[ci] = { val, parts: null };
      });
      if (Object.keys(cells).length) rows.push({ rNum: ri + 1, cells });
    });
    if (!rows.length) {
      doc.querySelectorAll('p').forEach((p, ri) => {
        const line = [...p.querySelectorAll('t')].map(x => x.textContent).join('').trim();
        if (!line) return;
        const cols = line.split(/\t|\s{2,}|[|،,;]/).map(s => s.trim()).filter(Boolean);
        const cells = {};
        cols.forEach((val, ci) => { cells[ci] = { val, parts: null }; });
        rows.push({ rNum: ri + 1, cells });
      });
    }
    return rows;
  }

  async function parsePdf(buffer) {
    const bytes = new Uint8Array(buffer);
    let latin = '';
    for (let i = 0; i < bytes.length; i++) latin += String.fromCharCode(bytes[i]);
    const chunks = [];
    const re = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
    let m;
    while ((m = re.exec(latin)) !== null) {
      let text = m[1];
      const raw = new Uint8Array(text.length);
      for (let i = 0; i < text.length; i++) raw[i] = text.charCodeAt(i);
      try {
        const out = await inflateBytes(raw, 'deflate');
        text = new TextDecoder('latin1').decode(out);
      } catch {}
      for (const tj of text.matchAll(/\(([^()]*)\)\s*Tj/g)) chunks.push(tj[1].replace(/\\([()\\])/g, '$1'));
      for (const arr of text.matchAll(/\[([\s\S]*?)\]\s*TJ/g)) {
        const joined = [...arr[1].matchAll(/\(([^()]*)\)/g)].map(x => x[1].replace(/\\([()\\])/g, '$1')).join('');
        if (joined.trim()) chunks.push(joined);
      }
      for (const hx of text.matchAll(/<([0-9A-Fa-f]{4,})>\s*Tj/g)) {
        if (hx[1].length % 4 === 0) {
          let s = '';
          for (let i = 0; i < hx[1].length; i += 4) {
            const code = parseInt(hx[1].slice(i, i + 4), 16);
            if (code >= 0x20 && code !== 0xFEFF) s += String.fromCharCode(code);
          }
          if (s.trim()) chunks.push(s);
        }
      }
    }
    const rows = [];
    chunks.join('\n').split(/\r?\n/).map(l => l.trim()).filter(Boolean).forEach((line, idx) => {
      const cols = line.split(/\t|\s{2,}|[|]/).map(s => s.trim()).filter(Boolean);
      const cells = {};
      cols.forEach((val, ci) => { cells[ci] = { val, parts: null }; });
      if (Object.keys(cells).length) rows.push({ rNum: idx + 1, cells });
    });
    return rows;
  }

  function parseCsv(text) {
    const clean = text.replace(/^\uFEFF/, '');
    const lines = clean.split(/\r?\n/).filter(l => l.trim());
    if (!lines.length) return [];
    const sep = lines[0].includes('\t') ? '\t' : (lines[0].includes(';') && !lines[0].includes(',') ? ';' : ',');
    return lines.map((line, ri) => {
      const cols = [];
      let cur = '', inQ = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') { if (inQ && line[i + 1] === '"') { cur += '"'; i++; } else inQ = !inQ; }
        else if (ch === sep && !inQ) { cols.push(cur.trim()); cur = ''; }
        else cur += ch;
      }
      cols.push(cur.trim());
      const cells = {};
      cols.forEach((val, ci) => { if (val !== '') cells[ci] = { val, parts: null }; });
      return { rNum: ri + 1, cells };
    });
  }

  async function parseFile(file, categories, centers) {
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    let rawRows = [];
    if (ext === 'xlsx') rawRows = await parseXlsx(await file.arrayBuffer());
    else if (ext === 'docx') rawRows = await parseDocx(await file.arrayBuffer());
    else if (ext === 'pdf') rawRows = await parsePdf(await file.arrayBuffer());
    else rawRows = parseCsv(await file.text());

    const syns = {
      work_custody: ['عهده العمل', 'عهده عمل'],
      admin_payroll: ['مسير اداري', 'رواتب'],
      construction_custody: ['اعمال انشائيه', 'انشائيه'],
      extra_custody: ['عهد اضافيه', 'عهده اضافيه', 'اضافيه'],
      diesel_custody: ['شراء ديزل', 'ديزل'],
      payroll_prep: ['تجهيز مسيرات'],
      held_amounts: ['مبالغ محتجزه', 'محتجزه'],
      dump_truck: ['شراء قلاب'],
      equip_repair: ['اصلاح معدات'],
      camp_repair: ['اصلاح الكمب'],
      proposed_diesel: ['الديزل المقترح'],
      liquid_asphalt: ['الاسفلت السائل'],
      subcontractors: ['مقاولي الباطن'],
      eid_disbursement: ['صرف العيد'],
    };

    const colMap = {};
    let hdrRow = 0;
    for (let i = 0; i < Math.min(7, rawRows.length); i++) {
      let hits = 0;
      for (const [ci, cell] of Object.entries(rawRows[i].cells)) {
        const nv = normAr(cell.val);
        if (!nv) continue;
        if (!Object.values(colMap).includes('__center__') && (nv.includes('الفرع') || nv.includes('المركز') || nv === 'البيان')) {
          colMap[ci] = '__center__'; hits++; continue;
        }
        if (nv.includes('الانتاج')) { colMap[ci] = '__prod__'; hits++; continue; }
        if (nv === 'الاجمالي' || nv === 'المجموع') continue;
        for (const cat of categories) {
          const cn = normAr(cat.name);
          if (nv === cn || nv.includes(cn) || (syns[cat.key] || []).some(s => nv.includes(s))) {
            colMap[ci] = cat.key; hits++; break;
          }
        }
      }
      if (hits >= 2) hdrRow = Math.max(hdrRow, rawRows[i].rNum);
    }

    const centerCol = Object.entries(colMap).find(([, v]) => v === '__center__')?.[0] ?? '1';
    const centerMap = new Map(centers.map(c => [normAr(c.name), c]));
    const centerAliases = {
      [normAr('صنعاء المنطقة الثانية')]: normAr('شبام'),
      [normAr('صنعاء المنطقة الأولى')]: normAr('صنعاء'),
      [normAr('صنعاء الحديدة')]: normAr('صنعاء - الحديدة'),
      [normAr('المخا')]: normAr('المخاء'),
      [normAr('عمران')]: normAr('صيانة عمران'),
      [normAr('الامانة')]: normAr('ترميمات الأمانه'),
      [normAr('مركز ذمار')]: normAr('ذمار'),
      [normAr('البيضاء')]: normAr('رداع البيضاء'),
      [normAr('اب')]: normAr('إب'),
    };
    const skip = ['الاجمالي العام', 'الاجمالي', 'ملاحظات', 'المتبقي', 'الرصيد', 'المبلغ المصروف', 'المبلغ بحسب الجدول'];
    const records = [];

    for (const row of rawRows) {
      if (row.rNum <= hdrRow) continue;
      const name = (row.cells[centerCol]?.val || '').trim();
      if (!name || /^#[A-Z0-9/!?]+$/i.test(name)) continue;
      const nn = normAr(name);
      if (/^\d+(\.\d+)?$/.test(nn) || skip.some(s => nn === s || nn.startsWith('الاجمالي'))) continue;
      const matched = centerMap.get(nn) || (centerAliases[nn] ? centerMap.get(centerAliases[nn]) : null) || null;
      const values = {};
      let prod = 0, total = 0, entries = 0;

      for (const [ci, key] of Object.entries(colMap)) {
        if (key === '__center__') continue;
        const cell = row.cells[ci];
        if (!cell) continue;
        const num = toNum(cell.val);
        if (key === '__prod__') prod = num;
        else if (num !== 0 || (cell.parts && cell.parts.length)) {
          const finalVal = num !== 0 ? num : cell.parts.reduce((a, b) => a + b, 0);
          const parts = cell.parts && Math.abs(cell.parts.reduce((a, b) => a + b, 0) - finalVal) < 1 ? cell.parts : [finalVal];
          values[key] = { amount: finalVal, parts };
          entries += parts.length;
          if (categories.find(c => c.key === key)?.group === 'program') total += finalVal;
        }
      }
      if (matched || Object.keys(values).length || prod > 0) {
        records.push({ rowNumber: row.rNum, centerName: name, centerId: matched?.id || null, values, prod, total, entries });
      }
    }

    return { filename: file.name, fileType: ext.toUpperCase(), totalScanned: rawRows.length, records };
  }

  return { parseFile };
})();

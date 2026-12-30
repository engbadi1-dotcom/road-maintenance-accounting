/* ==========================================================================
   Smart Zero-Error Arabic Financial SMS Parser Engine (v3.4.0)
   Parses real Yemeni Arabic transfer directives sent to/from Financial Director
   ========================================================================== */
(function () {
  'use strict';

  const AR_DIGITS = { '٠':'0','١':'1','٢':'2','٣':'3','٤':'4','٥':'5','٦':'6','٧':'7','٨':'8','٩':'9',
                      '۰':'0','۱':'1','۲':'2','۳':'3','۴':'4','۵':'5','۶':'6','۷':'7','۸':'8','۹':'9' };

  function toEnDigits(str) {
    return String(str || '').replace(/[٠-٩۰-۹]/g, ch => AR_DIGITS[ch] || ch);
  }

  function normAr(str) {
    return toEnDigits(str)
      .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
      .replace(/[أإآٱ]/g, 'ا')
      .replace(/ى/g, 'ي')
      .replace(/ة/g, 'ه')
      .replace(/ؤ/g, 'و')
      .replace(/ئ/g, 'ي')
      .replace(/[,،]/g, ',')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // Normalize common real-world SMS typos in directives without altering original text
  function fixSmsTypos(norm) {
    return norm
      .replace(/\bعلد\b/g, 'علي')
      .replace(/\bعلي\s+حساب\b/g, 'علي حساب')
      .replace(/\bقيدها\s+علد\b/g, 'قيدها علي')
      .replace(/\bوقيدها\s+علد\b/g, 'وقيدها علي')
      .replace(/\bاقيدها\b/g, 'قيدها')
      .replace(/\bتحزيل\b/g, 'تحويل')
      .replace(/\bلصيانه\b/g, 'ل صيانه')
      .replace(/\bلفرع\b/g, 'ل فرع')
      .replace(/\bلمركز\b/g, 'ل مركز')
      .replace(/\bللمركز\b/g, 'ل المركز')
      .replace(/\bللفرع\b/g, 'ل الفرع')
      .replace(/\bللصيانه\b/g, 'ل الصيانه')
      .replace(/\bللاداره\b/g, 'ل الاداره');
  }

  /* ---------------- ARABIC NUMBER WORD + DIGIT PARSER ---------------- */
  const UNITS = {
    'واحد': 1, 'احد': 1, 'احدي': 1, 'واحده': 1,
    'اثنين': 2, 'اثنان': 2, 'اتنين': 2, 'ثنتين': 2, 'اثنتين': 2, 'ثنتان': 2,
    'ثلاث': 3, 'ثلاثه': 3, 'تلاته': 3, 'تلات': 3,
    'اربع': 4, 'اربعه': 4,
    'خمس': 5, 'خمسه': 5,
    'ست': 6, 'سته': 6,
    'سبع': 7, 'سبعه': 7,
    'ثمان': 8, 'ثماني': 8, 'ثمانيه': 8, 'تمانيه': 8,
    'تسع': 9, 'تسعه': 9,
    'عشر': 10, 'عشره': 10,
    'احدعشر': 11, 'احدي عشر': 11, 'احد عشر': 11, 'حدعش': 11,
    'اثناعشر': 12, 'اثنا عشر': 12, 'اثني عشر': 12, 'اتناشر': 12,
    'ثلاثه عشر': 13, 'ثلاث عشر': 13,
    'اربعه عشر': 14, 'اربع عشر': 14,
    'خمسه عشر': 15, 'خمس عشر': 15,
    'سته عشر': 16, 'ست عشر': 16,
    'سبعه عشر': 17, 'سبع عشر': 17,
    'ثمانيه عشر': 18, 'ثماني عشر': 18,
    'تسعه عشر': 19, 'تسع عشر': 19
  };

  const TENS = {
    'عشرين': 20, 'عشرون': 20,
    'ثلاثين': 30, 'ثلاثون': 30, 'تلاتين': 30,
    'اربعين': 40, 'اربعون': 40,
    'خمسين': 50, 'خمسون': 50,
    'ستين': 60, 'ستون': 60,
    'سبعين': 70, 'سبعون': 70,
    'ثمانين': 80, 'ثمانون': 80, 'تمانين': 80,
    'تسعين': 90, 'تسعون': 90
  };

  const HUNDREDS = {
    'مايه': 100, 'مائه': 100, 'مئه': 100, 'ميه': 100,
    'مايتين': 200, 'مائتين': 200, 'مئتين': 200, 'ميتين': 200, 'مائتان': 200, 'مئتان': 200,
    'ثلاثمائه': 300, 'ثلاثمئه': 300, 'ثلاثميه': 300, 'تلتميه': 300,
    'اربعمائه': 400, 'اربعمئه': 400, 'اربعميه': 400,
    'خمسمائه': 500, 'خمسمئه': 500, 'خمسميه': 500,
    'ستمائه': 600, 'ستمئه': 600, 'ستميه': 600,
    'سبعمائه': 700, 'سبعمئه': 700, 'سبعميه': 700,
    'ثمانمائه': 800, 'ثمانمئه': 800, 'ثمانميه': 800, 'ثمنميه': 800,
    'تسعمائه': 900, 'تسعمئه': 900, 'تسعميه': 900
  };

  const FRACTIONS = {
    'نصف': 0.5, 'نص': 0.5,
    'ربع': 0.25,
    'ثلث': 1 / 3,
    'ثلاثه ارباع': 0.75, 'ثلاث ارباع': 0.75
  };

  const MILLION_WORDS = { 'مليون': 1, 'ملايين': 1, 'مليونين': 2, 'مليونان': 2 };
  const THOUSAND_WORDS = { 'الف': 1, 'الاف': 1, 'الفين': 2, 'الفان': 2 };

  function stripLeadingWaw(tok) {
    if (!tok || tok.length < 2 || tok[0] !== 'و') return { hadWaw: false, word: tok };
    const rest = tok.slice(1);
    if (
      UNITS[rest] != null || TENS[rest] != null || HUNDREDS[rest] != null ||
      FRACTIONS[rest] != null || MILLION_WORDS[rest] != null || THOUSAND_WORDS[rest] != null ||
      /^\d+(?:[.,]\d+)?$/.test(rest)
    ) {
      return { hadWaw: true, word: rest };
    }
    return { hadWaw: false, word: tok };
  }

  function isYearOrPhone(numStr, rawToken) {
    const clean = rawToken.replace(/,/g, '');
    if (/^0?7[01378]\d{7}$/.test(clean) || /^9677\d{8}$/.test(clean)) return true;
    const n = Number(clean);
    if (n >= 2020 && n <= 2035 && !rawToken.includes(',')) return true;
    return false;
  }

  function parseArabicAmounts(rawText) {
    const norm = fixSmsTypos(normAr(rawText));
    // Protect date strings like 24-12-2026 or 24/12/2026 from being parsed as money
    const sanitized = norm.replace(/\b\d{1,4}[\/\-]\d{1,2}[\/\-]\d{1,4}\b/g, ' __DATE__ ');
    // Separate punctuation while keeping commas inside numbers (e.g. 1,500,000) and decimals (2.5)
    const spaced = sanitized
      .replace(/(\d)([ا-ي])/g, '$1 $2')
      .replace(/([ا-ي])(\d)/g, '$1 $2')
      .replace(/(?<!\d)[,.;:!?()\[\]"\u061B\u061F]+|[,.;:!?()\[\]"\u061B\u061F]+(?!\d)/g, ' ');

    const rawTokens = spaced.split(/\s+/).filter(Boolean);
    // Expand leading "و" attached to number words into ["و", word]
    const tokens = [];
    for (let i = 0; i < rawTokens.length; i++) {
      const t = rawTokens[i];
      if (t === 'و') {
        tokens.push('و');
        continue;
      }
      const sw = stripLeadingWaw(t);
      if (sw.hadWaw) {
        tokens.push('و');
        tokens.push(sw.word);
      } else {
        tokens.push(t);
      }
    }

    // Merge 2-word numbers like "خمسه عشر", "ثلاثه ارباع"
    const merged = [];
    for (let i = 0; i < tokens.length; i++) {
      const pair = (i + 1 < tokens.length) ? (tokens[i] + ' ' + tokens[i + 1]) : '';
      if (UNITS[pair] != null || FRACTIONS[pair] != null) {
        merged.push(pair);
        i++;
      } else {
        merged.push(tokens[i]);
      }
    }

    function classifyToken(tok) {
      if (tok === 'و') return { kind: 'conj' };
      if (MILLION_WORDS[tok] != null) return { kind: 'scale', scale: 1000000, implicit: MILLION_WORDS[tok] };
      if (THOUSAND_WORDS[tok] != null) return { kind: 'scale', scale: 1000, implicit: THOUSAND_WORDS[tok] };
      if (FRACTIONS[tok] != null) return { kind: 'frac', val: FRACTIONS[tok] };
      if (HUNDREDS[tok] != null) return { kind: 'num', val: HUNDREDS[tok] };
      if (TENS[tok] != null) return { kind: 'num', val: TENS[tok] };
      if (UNITS[tok] != null) return { kind: 'num', val: UNITS[tok] };
      if (/^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(tok)) {
        return { kind: 'digit', val: Number(tok.replace(/,/g, '')), raw: tok };
      }
      if (/^\d+(?:\.\d+)?$/.test(tok)) {
        if (isYearOrPhone(tok, tok)) return { kind: 'other' };
        return { kind: 'digit', val: Number(tok), raw: tok };
      }
      return { kind: 'other' };
    }

    const candidates = [];
    let i = 0;
    while (i < merged.length) {
      const c0 = classifyToken(merged[i]);
      if (c0.kind === 'other' || c0.kind === 'conj') { i++; continue; }

      // Parse a full compound expression starting at i
      let total = 0;
      let currentGroup = 0;
      let hasCurrent = false;
      let lastScale = 0;
      let usedScale = false;
      let startIdx = i;
      let endIdx = i;

      while (i < merged.length) {
        const c = classifyToken(merged[i]);
        if (c.kind === 'other') break;

        if (c.kind === 'conj') {
          // Only consume 'و' if the NEXT token is numeric/scale/fraction
          const next = (i + 1 < merged.length) ? classifyToken(merged[i + 1]) : { kind: 'other' };
          if (next.kind === 'other' || next.kind === 'conj') break;
          i++;
          continue;
        }

        if (c.kind === 'digit' || c.kind === 'num') {
          // If the next token is a non-monetary unit like طن or لتر or عدد, avoid consuming unless followed by scale
          const nextTok = merged[i + 1] || '';
          const isUnitWord = /^(طن|اطنان|لتر|لترات|متر|كيلو|كيلومتر|برميل|براميل|شهر|اشهر|ايام|يوم|ساعه)$/.test(nextTok);
          if (isUnitWord && !usedScale) {
            // Skip quantity like "100 طن" unless no other amount exists
            break;
          }
          if (c.kind === 'digit' && c.val >= 1000 && !hasCurrent && total === 0) {
            // Standalone large digit like 1,500,000 or 450000
            total += c.val;
            lastScale = c.val >= 1000000 ? 1000000 : 1000;
            endIdx = i;
            i++;
            // Check if followed by "و نص" or "الف" (unlikely for >=1000)
            continue;
          }
          currentGroup += c.val;
          hasCurrent = true;
          endIdx = i;
          i++;
          continue;
        }

        if (c.kind === 'frac') {
          // Look ahead: "نص مليون" or "ربع مليون" vs "مليون ونص"
          const next = (i + 1 < merged.length) ? classifyToken(merged[i + 1]) : { kind: 'other' };
          if (next.kind === 'scale') {
            currentGroup += c.val;
            hasCurrent = true;
            endIdx = i;
            i++;
          } else if (lastScale > 0) {
            total += Math.round(c.val * lastScale);
            lastScale = 0;
            endIdx = i;
            i++;
          } else {
            break;
          }
          continue;
        }

        if (c.kind === 'scale') {
          const mult = hasCurrent ? currentGroup : c.implicit;
          total += Math.round(mult * c.scale);
          currentGroup = 0;
          hasCurrent = false;
          lastScale = c.scale;
          usedScale = true;
          endIdx = i;
          i++;
          continue;
        }
      }

      if (hasCurrent) {
        total += currentGroup;
      }

      const rawSlice = merged.slice(startIdx, endIdx + 1).join(' ');
      const nextAfter = merged[endIdx + 1] || '';
      const followedByNonMoneyUnit = /^(طن|اطنان|لتر|لترات|متر|كيلو|كيلومتر|برميل|براميل|شهر|اشهر|ايام|يوم|ساعه|سياره|قلاب|مولد|خزان|منشار)$/.test(nextAfter);
      const precededByQty = /^(عدد|سعه|وزن|كميه)$/.test(merged[startIdx - 1] || '');

      // Valid financial transfer amount: either >= 1000 (or >= 500 with currency word ريال/ر.ي) and not a quantity
      const followedByCurrency = /^(ريال|ريالات|ر\.ي|ريال يمني|الف)$/.test(nextAfter);
      if (total >= 1000 && !followedByNonMoneyUnit && !precededByQty) {
        candidates.push({ amount: Math.round(total), rawMatch: rawSlice, usedScale, startIdx, endIdx });
      } else if (total > 0 && followedByCurrency && !followedByNonMoneyUnit) {
        candidates.push({ amount: Math.round(total), rawMatch: rawSlice, usedScale, startIdx, endIdx });
      }

      if (i === startIdx) i++;
    }

    return candidates;
  }

  /* ---------------- CENTER & BRANCH MATCHER ---------------- */
  // Official aliases & synonyms mapped to canonical normalized center names
  const CENTER_ALIASES = [
    { patterns: ['صنعاء المنطقه الثانيه', 'المنطقه الثانيه', 'صنعاء 2', 'صنعاء ثانيه', 'شبام', 'صيانه شبام', 'مركز شبام'], target: 'شبام' },
    { patterns: ['صيانه عمران', 'مركز صيانه عمران', 'مركز عمران'], target: 'صيانة عمران' },
    { patterns: ['فرع عمران'], target: 'فرع عمران' },
    { patterns: ['فرع صعده'], target: 'فرع صعدة' },
    { patterns: ['صيانه صعده', 'مركز صعده', 'صعده'], target: 'صعدة' },
    { patterns: ['فرع حجه'], target: 'فرع حجه' },
    { patterns: ['صيانه حجه', 'مركز حجه', 'حجه'], target: 'حجة' },
    { patterns: ['فرع ذمار'], target: 'فرع ذمار' },
    { patterns: ['ذمار الحسينيه', 'الحسينيه'], target: 'ذمار الحسينية' },
    { patterns: ['مجمع ذمار'], target: 'مجمع ذمار' },
    { patterns: ['صيانه ذمار', 'مركز ذمار', 'ذمار'], target: 'ذمار' },
    { patterns: ['فرع الجوف'], target: 'فرع الجوف' },
    { patterns: ['صيانه الجوف', 'مركز الجوف', 'الجوف'], target: 'الجوف' },
    { patterns: ['صنعاء الحديده', 'صنعاء - الحديده', 'خط الحديده'], target: 'صنعاء - الحديدة' },
    { patterns: ['صنعاء المنطقه الاولي', 'المنطقه الاولي', 'صيانه صنعاء', 'مركز صنعاء', 'صنعاء'], target: 'صنعاء' },
    { patterns: ['ترميمات الامانه', 'امانه العاصمه', 'الامانه'], target: 'ترميمات الأمانه' },
    { patterns: ['صيانه يريم', 'مركز يريم', 'يريم'], target: 'يريم' },
    { patterns: ['صيانه اب', 'مركز اب', 'فرع اب', 'اب'], target: 'إب' },
    { patterns: ['مجمع تعز'], target: 'مجمع تعز' },
    { patterns: ['صيانه تعز', 'مركز تعز', 'تعز'], target: 'تعز' },
    { patterns: ['رداع البيضاء', 'رداع', 'البيضاء', 'صيانه رداع', 'صيانه البيضاء'], target: 'رداع البيضاء' },
    { patterns: ['مدينه الشرق', 'صيانه مدينه الشرق'], target: 'مدينة الشرق' },
    { patterns: ['صيانه الحديده', 'مركز الحديده', 'الحديده'], target: 'الحديدة' },
    { patterns: ['صيانه حرض', 'مركز حرض', 'حرض'], target: 'حرض' },
    { patterns: ['صيانه المحويت', 'مركز المحويت', 'المحويت'], target: 'المحويت' },
    { patterns: ['صيانه جحانه', 'مركز جحانه', 'جحانه'], target: 'جحانة' },
    { patterns: ['صيانه ريمه', 'مركز ريمه', 'ريمه'], target: 'ريمة' },
    { patterns: ['صيانه المخاء', 'صيانه المخا', 'المخاء', 'المخا'], target: 'المخاء' },
    { patterns: ['الدراسات والتصاميم', 'الدراسات', 'التصاميم'], target: 'الدراسات والتصاميم' },
    { patterns: ['السلامه المروريه', 'السلامه'], target: 'السلامة المرورية' },
    { patterns: ['المهندسين المشرفين', 'المشرفين'], target: 'المهندسين المشرفين' },
    { patterns: ['مجمع باجل', 'باجل'], target: 'مجمع باجل' },
    { patterns: ['الاداره العامه للصيانه', 'الاداره العامه'], target: 'الإدارة العامة للصيانة' }
  ];

  function buildWordRegex(phrase) {
    const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // Allow optional Arabic preposition prefix (ل / ب / في / من / ال)
    return new RegExp('(?:^|\\s)(?:ل|ب|ف)?(?:ال)?' + escaped.replace(/^ال/, '') + '(?=$|\\s|[,.;:!?])');
  }

  function findCentersInSegment(segNorm, centers) {
    const hits = [];
    const byNormName = new Map();
    for (const c of (centers || [])) {
      const n = normAr(c.name);
      if (!byNormName.has(n)) byNormName.set(n, c);
    }

    // 1) Alias table (longest/most specific patterns first!)
    for (const entry of CENTER_ALIASES) {
      const targetNorm = normAr(entry.target);
      const centerObj = byNormName.get(targetNorm) || (centers || []).find(c => normAr(c.name) === targetNorm);
      if (!centerObj) continue;
      for (const pat of entry.patterns) {
        const pNorm = normAr(pat);
        // Special guard for very short 2-letter center name "اب" so it doesn't match inside words
        const rx = pNorm.length <= 2
          ? new RegExp('(?:^|\\s)(?:ل|لـ|صيانه\\s+|فرع\\s+|مركز\\s+)?' + pNorm + '(?=$|\\s|[,.;:!?])')
          : buildWordRegex(pNorm);
        const m = segNorm.match(rx);
        if (m) {
          // Specificity score: multi-word (like "صيانه عمران" or "فرع عمران") beats single word!
          const wordCount = pNorm.split(/\s+/).length;
          const score = 60 + wordCount * 20 + Math.min(pNorm.length, 20);
          hits.push({ center: centerObj, matchedText: m[0].trim(), score });
          break;
        }
      }
    }

    // 2) Direct dynamic match against ALL centers in db.centers (supports user-added centers!)
    for (const c of (centers || [])) {
      const cNorm = normAr(c.name);
      if (cNorm.length < 3) continue;
      if (hits.some(h => h.center.id === c.id)) continue;
      const rx = buildWordRegex(cNorm);
      const m = segNorm.match(rx);
      if (m) {
        const wordCount = cNorm.split(/\s+/).length;
        const score = 55 + wordCount * 18 + Math.min(cNorm.length, 20);
        hits.push({ center: c, matchedText: m[0].trim(), score });
      }
    }

    // Special disambiguation: if text says just "عمران" without "فرع", prefer "صيانة عمران" over "فرع عمران"
    if (hits.length === 0 && /(?:^|\s)(?:ل)?عمران(?=$|\s|[,.;:!?])/.test(segNorm)) {
      const cObj = byNormName.get(normAr('صيانة عمران')) || byNormName.get(normAr('فرع عمران'));
      if (cObj) hits.push({ center: cObj, matchedText: 'عمران', score: 75 });
    }

    hits.sort((a, b) => b.score - a.score);
    // Deduplicate by center.id
    const uniq = [];
    const seen = new Set();
    for (const h of hits) {
      if (!seen.has(h.center.id)) { seen.add(h.center.id); uniq.push(h); }
    }
    return uniq;
  }

  function matchCenter(rawText, centers) {
    const norm = fixSmsTypos(normAr(rawText));

    // Priority 1: Explicit accounting attribution clause ("وقيدها علي ...", "علي حساب ...", "لحساب ...", "خصما علي ...")
    const attrRx = /(?:قيدها\s+علي|قيدها\s+ل|قيد\s+علي|علي\s+حساب|لحساب|تسجل\s+علي|سجلها\s+علي|خصما\s+علي|تحمل\s+علي)\s+(.+)$/;
    const attrMatch = norm.match(attrRx);
    if (attrMatch && attrMatch[1]) {
      const attrHits = findCentersInSegment(attrMatch[1], centers);
      if (attrHits.length > 0) {
        return {
          center: attrHits[0].center,
          matchedText: attrHits[0].matchedText,
          score: 98,
          fromAttribution: true,
          candidates: attrHits.slice(0, 4).map(h => h.center)
        };
      }
    }

    // Priority 2: Full text matching
    const fullHits = findCentersInSegment(norm, centers);
    if (fullHits.length > 0) {
      // If top hit is "صيانة عمران" or "فرع عمران", keep exact winner
      return {
        center: fullHits[0].center,
        matchedText: fullHits[0].matchedText,
        score: fullHits[0].score >= 85 ? 95 : 85,
        fromAttribution: false,
        candidates: fullHits.slice(0, 4).map(h => h.center)
      };
    }

    return { center: null, matchedText: '', score: 0, fromAttribution: false, candidates: [] };
  }

  /* ---------------- CATEGORY / CUSTODY CLASSIFIER ---------------- */
  const CATEGORY_RULES = [
    { key: 'equip_repair', weight: 10, words: [
      'صيانه معدات', 'اصلاح معدات', 'صيانه معده', 'اصلاح معده', 'معدات', 'قطع غيار', 'اسبير',
      'صيانه قلاب', 'اصلاح قلاب', 'شيول', 'جريدر', 'بوكلين', 'حفار', 'دكاك', 'بلدوزر',
      'بطاريه', 'بطاريات', 'تواير', 'اطارات', 'كفرات', 'زيوت', 'فلاتر', 'مكينه', 'هيدروليك', 'ورشه', 'ميكانيك'
    ]},
    { key: 'construction_custody', weight: 10, words: [
      'اعمال انشائيه', 'عهده انشائيه', 'عهده اعمال انشائيه', 'مواد انشائيه', 'مواد بناء',
      'قيمة حديد', 'قيمه حديد', 'حديد', 'اسمنت', 'سمنت', 'بلك', 'احجار', 'جبيون', 'شبك جبيون',
      'عبارات', 'جدار ساند', 'جدران سانده', 'خرسانه', 'صب خرسانه', 'رمل', 'نيس', 'كري', 'انشائيه'
    ]},
    { key: 'extra_custody', weight: 10, words: [
      'سلفه علي مستحقاته', 'سلفه علي مستحقات', 'سلفه', 'سلف', 'مستحقاته', 'مستحقات',
      'عهده اضافيه', 'عهد اضافيه', 'عهده طارئه', 'اضافيه', 'سلفه شخصيه', 'تحت الحساب'
    ]},
    { key: 'diesel_custody', weight: 10, words: [
      'شراء ديزل', 'عهده ديزل', 'عهده شراء ديزل', 'ديزل', 'محروقات', 'بترول', 'وقود', 'سولار', 'مازوت'
    ]},
    { key: 'work_custody', weight: 9, words: [
      'عهده عمل', 'عهده العمل', 'عهده تشغيل', 'عهده تشغيليه', 'عهده صيانه', 'عهده مركز',
      'نثريات', 'تغذيه', 'مصروفات تشغيليه', 'عهده شهر', 'عهده'
    ]},
    { key: 'camp_repair', weight: 10, words: [
      'اصلاح الكمب', 'صيانه الكمب', 'الكمب', 'سكن العمال', 'معسكر', 'مخيم الصيانه'
    ]},
    { key: 'dump_truck', weight: 10, words: [
      'شراء قلاب', 'شراء قلابات', 'قيمه قلاب'
    ]},
    { key: 'liquid_asphalt', weight: 10, words: [
      'اسفلت سائل', 'الاسفلت السائل', 'اسفلت', 'قار', 'زفت', 'خلطه اسفلتيه', 'بيتومين', 'خلاطه'
    ]},
    { key: 'subcontractors', weight: 10, words: [
      'مقاولي الباطن', 'مقاول الباطن', 'مقاول', 'مستخلص مقاول', 'مقاوله'
    ]},
    { key: 'payroll_prep', weight: 10, words: [
      'تجهيز مسيرات', 'تجهيز مسير', 'رفع مسيرات'
    ]},
    { key: 'admin_payroll', weight: 9, words: [
      'مسير اداري', 'مسير', 'رواتب', 'مرتبات', 'اجور', 'بدل مناوبه', 'بدل سفر', 'بدل اشراف', 'بدلات', 'حوافز', 'مكافاه'
    ]},
    { key: 'held_amounts', weight: 10, words: [
      'مبالغ محتجزه', 'محتجزه', 'تامينات', 'ضمان اعمال'
    ]},
    { key: 'eid_disbursement', weight: 10, words: [
      'صرف العيد', 'عيديه', 'العيد', 'رمضان'
    ]},
    { key: 'proposed_diesel', weight: 10, words: [
      'الديزل المقترح', 'ديزل مقترح', 'ديزل اسبوعين'
    ]}
  ];

  function matchCategory(rawText, categories, customRules) {
    const norm = fixSmsTypos(normAr(rawText));
    const availableKeys = new Set((categories || []).map(c => c.key));

    // 1) Check user custom rules first (highest priority!)
    if (Array.isArray(customRules)) {
      for (const r of customRules) {
        const kw = normAr(r.keyword || '');
        if (kw && availableKeys.has(r.catKey) && norm.includes(kw)) {
          const cat = categories.find(c => c.key === r.catKey);
          return { catKey: r.catKey, catName: cat ? cat.name : r.catKey, matchedKeyword: r.keyword, explicit: true, score: 98 };
        }
      }
    }

    // 2) Built-in smart rules (longest keyword match wins!)
    let best = null;
    for (const rule of CATEGORY_RULES) {
      if (!availableKeys.has(rule.key)) continue;
      for (const w of rule.words) {
        const wn = normAr(w);
        if (norm.includes(wn)) {
          const sc = rule.weight * 10 + wn.length * 2;
          if (!best || sc > best.sc) {
            best = { key: rule.key, matchedKeyword: w, sc };
          }
        }
      }
    }

    if (best) {
      const cat = (categories || []).find(c => c.key === best.key);
      return { catKey: best.key, catName: cat ? cat.name : best.key, matchedKeyword: best.matchedKeyword, explicit: true, score: 95 };
    }

    // 3) Direct match against any custom category name added by user
    for (const c of (categories || [])) {
      const cn = normAr(c.name);
      if (cn.length >= 3 && norm.includes(cn)) {
        return { catKey: c.key, catName: c.name, matchedKeyword: c.name, explicit: true, score: 92 };
      }
    }

    // 4) Safe fallback to work_custody (flagged as non-explicit so user verifies!)
    const fallback = (categories || []).find(c => c.key === 'work_custody') || (categories && categories[0]);
    return {
      catKey: fallback ? fallback.key : 'work_custody',
      catName: fallback ? fallback.name : 'عهدة العمل',
      matchedKeyword: '',
      explicit: false,
      score: 45
    };
  }

  /* ---------------- BENEFICIARY & PERIOD EXTRACTION ---------------- */
  function extractBeneficiary(rawText, matchedCenterText) {
    const clean = String(rawText || '').replace(/\s+/g, ' ').trim();
    // Pattern: "ل <person name> وقيدها ..." or "باسم <person name>" or "للاخ <person name>"
    const m1 = clean.match(/(?:^|\s)(?:ل|لـ|للاخ|للأخ|للمهندس|باسم|لصالح)\s+([\u0621-\u064A]+(?:\s+[\u0621-\u064A]+){0,2}?)(?=\s+(?:وقيدها|قيدها|وقيد|قيد|وتسجل|تسجل|علي|على|علد|سلفة|سلفه|مقابل|قيمة|قيمه|عهدة|عهده|من|عن|في|شهر|$|\.|,))/);
    if (m1 && m1[1]) {
      const cand = m1[1].trim();
      const candNorm = normAr(cand);
      const stopStarts = /^(صيانه|فرع|مركز|الاداره|مجمع|قيمة|قيمه|مقابل|عهده|سلفه|ديزل|اصلاح|شراء|اعمال|ترميمات|الدراسات|السلامه|المهندسين|صنعاء|عمران|صعده|حجه|الحديده|ذمار|اب|يريم|تعز|الجوف|المحويت|جحانه|شبام|ريمه|المخاء|رداع|البيضاء)/;
      if (candNorm.length >= 3 && !stopStarts.test(candNorm) && (!matchedCenterText || !normAr(matchedCenterText).includes(candNorm))) {
        return cand;
      }
    }
    return '';
  }

  const AR_MONTH_MAP = {
    'يناير': 1, 'فبراير': 2, 'مارس': 3, 'ابريل': 4, 'أبريل': 4, 'مايو': 5, 'يونيو': 6,
    'يوليو': 7, 'اغسطس': 8, 'أغسطس': 8, 'سبتمبر': 9, 'اكتوبر': 10, 'أكتوبر': 10, 'نوفمبر': 11, 'ديسمبر': 12
  };

  function detectPeriod(rawText, dateMs, periods, activePeriodId) {
    const norm = normAr(rawText);
    // 1) Explicit Arabic month name inside SMS (e.g. "شهر نوفمبر" or "ديسمبر")
    for (const [mName, mNum] of Object.entries(AR_MONTH_MAP)) {
      const mn = normAr(mName);
      if (new RegExp('(?:^|\\s)' + mn + '(?=$|\\s|[,.;:!?])').test(norm)) {
        const yMatch = norm.match(/\b(202\d|203\d)\b/);
        const targetYear = yMatch ? Number(yMatch[1]) : (dateMs ? new Date(dateMs).getFullYear() : 2026);
        const found = (periods || []).find(p => p.month === mNum && p.year === targetYear)
                   || (periods || []).find(p => p.month === mNum);
        if (found) return found.id;
      }
    }
    // 2) Match SMS timestamp month/year if it exists in periods
    if (dateMs && dateMs > 0) {
      const d = new Date(dateMs);
      const y = d.getFullYear(), m = d.getMonth() + 1;
      const found = (periods || []).find(p => p.year === y && p.month === m);
      if (found) return found.id;
    }
    // 3) Fallback to currently selected period
    return activePeriodId || (periods && periods[0] ? periods[0].id : 1);
  }

  /* ---------------- TRANSFER INTENT & FINGERPRINT ---------------- */
  const DIRECTIVE_RX = /(?:^|\s)(?:حول|حولو|حولوا|تحويل|اصرف|اصرفو|اصرفوا|صرف|سلم|سلمو|ادفع|ادفعو|قيد|قيدها|وقيدها|عهدة|عهده|سلفة|سلفه|مقابل|قيمة|قيمه|ديزل|صيانة|صيانه|اصلاح|معدات|مستحقات)/;

  function hashStr(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36);
  }

  function fingerprint(sms) {
    if (sms.smsId) return 'sms_' + String(sms.smsId);
    const bodyKey = normAr(sms.body || '').slice(0, 140);
    const minBucket = sms.dateMs ? Math.floor(sms.dateMs / 60000) : 0;
    return 'txt_' + hashStr(bodyKey + '|' + minBucket);
  }

  function formatDateParts(dateMs) {
    const d = (dateMs && dateMs > 0) ? new Date(dateMs) : new Date();
    const pad = n => String(n).padStart(2, '0');
    return {
      date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
      time: `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`,
      shortTime: `${pad(d.getHours())}:${pad(d.getMinutes())}`
    };
  }

  /* ---------------- MAIN PARSE ENTRYPOINT ---------------- */
  function parseSingleMessage(sms, ctx) {
    const rawBody = String(sms.body || '').trim();
    if (!rawBody) return null;

    const norm = fixSmsTypos(normAr(rawBody));
    const hasDirective = DIRECTIVE_RX.test(norm);
    const amounts = parseArabicAmounts(rawBody);
    const amountObj = amounts.length > 0 ? amounts[0] : null;
    const centerRes = matchCenter(rawBody, ctx.centers || []);
    const catRes = matchCategory(rawBody, ctx.categories || [], ctx.customRules || []);
    const beneficiary = extractBeneficiary(rawBody, centerRes.matchedText);
    const periodId = detectPeriod(rawBody, sms.dateMs, ctx.periods || [], ctx.activePeriodId);
    const dt = formatDateParts(sms.dateMs);

    // Filter out non-financial casual messages when scanning SMS inbox/sent
    const isFinancial = !!(amountObj && (hasDirective || centerRes.center));

    // Confidence score (0..100)
    let confidence = 0;
    const warnings = [];
    if (amountObj && amountObj.amount > 0) {
      confidence += 35;
    } else {
      warnings.push('لم يتم اكتشاف مبلغ مالي واضح في الرسالة');
    }
    if (centerRes.center) {
      confidence += centerRes.score >= 90 ? 35 : 25;
    } else {
      warnings.push('لم يتم تحديد المركز أو الفرع — يرجى اختياره يدوياً');
    }
    if (catRes.explicit) {
      confidence += 20;
    } else {
      confidence += 6;
      warnings.push('تم اختيار «عهدة العمل» افتراضياً لعدم ذكر بند صريح — يرجى التأكد');
    }
    if (hasDirective) confidence += 10;
    if (amounts.length > 1) {
      warnings.push(`تحتوي الرسالة على أكثر من مبلغ (${amounts.map(a => a.amount.toLocaleString('en-US')).join(' ، ')}) — يرجى التحقق`);
      confidence = Math.max(55, confidence - 12);
    }

    // Build crisp executive voucher description preserving full SMS audit trail
    const parts = [];
    if (beneficiary) parts.push(`المستفيد: ${beneficiary}`);
    if (catRes.explicit && catRes.matchedKeyword) parts.push(catRes.catName);
    parts.push(`نص SMS: «${rawBody}»`);
    const desc = parts.join(' — ');

    return {
      id: fingerprint(sms),
      smsId: sms.smsId || '',
      address: sms.address || '',
      direction: sms.type === 1 ? 'واردة' : (sms.type === 2 ? 'صادرة للمدير المالي' : 'رسالة ملصقة/مُشارَكة'),
      rawBody,
      isFinancial,
      amount: amountObj ? amountObj.amount : 0,
      amountRaw: amountObj ? amountObj.rawMatch : '',
      centerId: centerRes.center ? centerRes.center.id : '',
      centerName: centerRes.center ? centerRes.center.name : '',
      centerCandidates: centerRes.candidates || [],
      catKey: catRes.catKey,
      catName: catRes.catName,
      catExplicit: catRes.explicit,
      beneficiary,
      periodId,
      date: dt.date,
      time: dt.time,
      dateMs: sms.dateMs || Date.now(),
      desc,
      confidence: Math.min(100, confidence),
      warnings,
      status: 'pending'
    };
  }

  // Split pasted multi-line batch where each line is a separate transfer directive
  function parseBatchText(text, ctx) {
    const lines = String(text || '').split(/\r?\n+/).map(l => l.trim()).filter(Boolean);
    if (lines.length <= 1) {
      const one = parseSingleMessage({ body: text, dateMs: Date.now(), type: 0 }, ctx);
      return one ? [one] : [];
    }
    const results = [];
    const now = Date.now();
    lines.forEach((line, idx) => {
      const p = parseSingleMessage({ body: line, dateMs: now + idx * 1000, type: 0 }, ctx);
      if (p) results.push(p);
    });
    return results;
  }

  window.RMSmsParser = {
    normAr,
    toEnDigits,
    parseArabicAmounts,
    matchCenter,
    matchCategory,
    extractBeneficiary,
    parseSingleMessage,
    parseBatchText,
    fingerprint
  };
})();

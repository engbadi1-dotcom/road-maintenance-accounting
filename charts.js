// High-DPI Multi-Shape & Multi-Style Canvas Chart Engine (100% Offline)
window.RMCharts = (() => {
  const PALETTES = {
    executive: { name: 'زمردي تنفيذي', colors: ['#0E322A', '#C48B2E', '#1D7A5F', '#2B5B84', '#B8502C', '#5A6D66', '#8B5A2B'] },
    asphalt: { name: 'هندسي طرق', colors: ['#26302D', '#D9942A', '#4A6158', '#B44726', '#7A8C84', '#E5B75C', '#3A4A44'] },
    ocean: { name: 'محيطي حديث', colors: ['#0C4A6E', '#0F766E', '#15803D', '#0284C7', '#D97706', '#334155', '#0D9488'] },
    print: { name: 'تباين طباعة', colors: ['#111111', '#555555', '#888888', '#1F4E3D', '#8C5B1A', '#991B1B', '#1E3A5F'] },
  };

  function compact(n) {
    const a = Math.abs(n);
    if (a >= 1e9) return (n / 1e9).toFixed(1) + 'B';
    if (a >= 1e6) return (n / 1e6).toFixed(1) + 'M';
    if (a >= 1e3) return (n / 1e3).toFixed(0) + 'K';
    return String(Math.round(n));
  }

  function render(canvas, opts) {
    if (!canvas) return;
    const { type = 'bar', style = 'executive', labels = [], datasets = [], showValues = true, legendEl = null } = opts;
    const pal = (PALETTES[style] || PALETTES.executive).colors;
    const cs = getComputedStyle(document.documentElement);
    const ink = cs.getPropertyValue('--ink').trim() || '#12201C';
    const muted = cs.getPropertyValue('--ink-3').trim() || '#7A8A84';
    const grid = cs.getPropertyValue('--border').trim() || 'rgba(14,50,42,0.12)';
    const surface = cs.getPropertyValue('--surface').trim() || '#FFFFFF';

    const w = Math.max(270, Math.floor((canvas.parentElement?.clientWidth || 340) - 24));
    const h = Number(canvas.dataset.h || 280);
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';

    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.font = '11.5px "Noto Sans Arabic", Tahoma, sans-serif';

    if (legendEl) {
      const items = type === 'doughnut'
        ? labels.map((l, i) => [l, pal[i % pal.length]])
        : datasets.map((d, i) => [d.label, d.color || pal[i % pal.length]]);
      legendEl.innerHTML = items.map(([l, c]) =>
        `<span class="legend-item"><span class="legend-dot" style="background:${c}"></span><span>${String(l).replace(/</g, '&lt;')}</span></span>`
      ).join('');
    }

    if (!labels.length || !datasets.length) {
      ctx.fillStyle = muted;
      ctx.textAlign = 'center';
      ctx.fillText('لا توجد بيانات كافية للعرض', w / 2, h / 2);
      return;
    }

    if (type === 'doughnut') {
      const data = datasets[0].data;
      const total = data.reduce((s, v) => s + Math.max(0, Number(v || 0)), 0);
      if (total <= 0) { ctx.fillStyle = muted; ctx.textAlign = 'center'; ctx.fillText('الإجمالي صفر', w / 2, h / 2); return; }
      const cx = w / 2, cy = h / 2, r = Math.min(w, h) * 0.37, ir = r * 0.56;
      let a = -Math.PI / 2;
      data.forEach((v, i) => {
        const val = Math.max(0, Number(v || 0));
        const sl = (val / total) * Math.PI * 2;
        if (sl < 0.003) return;
        ctx.beginPath(); ctx.arc(cx, cy, r, a, a + sl); ctx.arc(cx, cy, ir, a + sl, a, true); ctx.closePath();
        ctx.fillStyle = pal[i % pal.length]; ctx.fill();
        ctx.strokeStyle = surface; ctx.lineWidth = 2.5; ctx.stroke();
        const pct = (val / total) * 100;
        if (pct >= 5) {
          const mid = a + sl / 2;
          ctx.fillStyle = ink;
          ctx.textAlign = Math.cos(mid) >= 0 ? 'left' : 'right';
          ctx.font = 'bold 10.5px sans-serif';
          ctx.fillText(pct.toFixed(1) + '%', cx + Math.cos(mid) * (r + 14), cy + Math.sin(mid) * (r + 14) + 3);
        }
        a += sl;
      });
      ctx.fillStyle = muted; ctx.textAlign = 'center'; ctx.font = '11px sans-serif';
      ctx.fillText('الإجمالي', cx, cy - 6);
      ctx.fillStyle = ink; ctx.font = 'bold 15px sans-serif';
      ctx.fillText(compact(total), cx, cy + 14);
      return;
    }

    if (type === 'radar' && labels.length >= 3) {
      const axes = Math.min(labels.length, 10), cx = w / 2, cy = h / 2 + 4, r = Math.min(w, h) * 0.33;
      const maxV = Math.max(1, ...datasets.flatMap(d => d.data.slice(0, axes).map(Number)));
      ctx.strokeStyle = grid; ctx.lineWidth = 1;
      for (let g = 1; g <= 4; g++) {
        ctx.beginPath();
        for (let i = 0; i < axes; i++) {
          const ang = -Math.PI / 2 + i * Math.PI * 2 / axes;
          const x = cx + Math.cos(ang) * r * g / 4, y = cy + Math.sin(ang) * r * g / 4;
          i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
        }
        ctx.closePath(); ctx.stroke();
      }
      for (let i = 0; i < axes; i++) {
        const ang = -Math.PI / 2 + i * Math.PI * 2 / axes;
        ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(ang) * r, cy + Math.sin(ang) * r); ctx.stroke();
        ctx.fillStyle = ink; ctx.textAlign = 'center';
        ctx.fillText(labels[i].slice(0, 11), cx + Math.cos(ang) * (r + 17), cy + Math.sin(ang) * (r + 17) + 4);
      }
      datasets.forEach((ds, di) => {
        const col = ds.color || pal[di % pal.length];
        ctx.beginPath();
        for (let i = 0; i < axes; i++) {
          const ang = -Math.PI / 2 + i * Math.PI * 2 / axes;
          const rr = (Math.max(0, Number(ds.data[i] || 0)) / maxV) * r;
          const x = cx + Math.cos(ang) * rr, y = cy + Math.sin(ang) * rr;
          i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
        }
        ctx.closePath(); ctx.fillStyle = col + '30'; ctx.fill(); ctx.strokeStyle = col; ctx.lineWidth = 2.2; ctx.stroke();
      });
      return;
    }

    if (type === 'horizontalBar') {
      const pad = { t: 10, r: 106, b: 16, l: 48 }, cw = w - pad.l - pad.r, ch = h - pad.t - pad.b;
      const maxV = Math.max(1, ...datasets.flatMap(d => d.data.map(Number))) * 1.15;
      const rh = ch / labels.length;
      labels.forEach((lbl, i) => {
        const gy = pad.t + i * rh;
        const bh = Math.max(5, Math.min(16, (rh * 0.72) / datasets.length));
        const sy = gy + (rh - bh * datasets.length) / 2;
        datasets.forEach((ds, di) => {
          const val = Math.max(0, Number(ds.data[i] || 0));
          const bw = (val / maxV) * cw;
          const bx = w - pad.r - bw;
          ctx.fillStyle = ds.color || pal[di % pal.length];
          ctx.fillRect(bx, sy + di * (bh + 2), bw, bh);
          if (showValues && val > 0) {
            ctx.fillStyle = ink; ctx.textAlign = 'right'; ctx.font = '600 9.5px sans-serif';
            ctx.fillText(compact(val), bx - 5, sy + di * (bh + 2) + bh - 1);
          }
        });
        ctx.fillStyle = ink; ctx.textAlign = 'right'; ctx.font = '11px sans-serif';
        ctx.fillText(lbl.slice(0, 14), w - 6, gy + rh / 2 + 4);
      });
      return;
    }

    const pad = { t: 22, r: 14, b: 58, l: 48 }, cw = w - pad.l - pad.r, ch = h - pad.t - pad.b;
    const maxV = (type === 'stackedBar'
      ? Math.max(1, ...labels.map((_, i) => datasets.reduce((s, d) => s + Math.max(0, Number(d.data[i] || 0)), 0)))
      : Math.max(1, ...datasets.flatMap(d => d.data.map(Number)))) * 1.15;

    ctx.strokeStyle = grid; ctx.lineWidth = 1; ctx.fillStyle = muted; ctx.textAlign = 'right'; ctx.font = '10.5px sans-serif';
    for (let s = 0; s <= 4; s++) {
      const y = pad.t + ch - ch * s / 4;
      ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(w - pad.r, y); ctx.stroke();
      ctx.fillText(compact(maxV * s / 4), pad.l - 6, y + 3);
    }

    if (type === 'line' || type === 'area') {
      const xs = labels.length > 1 ? cw / (labels.length - 1) : cw / 2;
      datasets.forEach((ds, di) => {
        const col = ds.color || pal[di % pal.length];
        const pts = labels.map((_, i) => ({
          x: labels.length > 1 ? pad.l + i * xs : pad.l + cw / 2,
          y: pad.t + ch - (Math.max(0, Number(ds.data[i] || 0)) / maxV) * ch,
          v: Number(ds.data[i] || 0)
        }));
        if (type === 'area' && pts.length > 1) {
          ctx.beginPath(); ctx.moveTo(pts[0].x, pad.t + ch); pts.forEach(p => ctx.lineTo(p.x, p.y));
          ctx.lineTo(pts[pts.length - 1].x, pad.t + ch); ctx.closePath();
          ctx.fillStyle = col + '26'; ctx.fill();
        }
        ctx.beginPath(); pts.forEach((p, i) => i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y));
        ctx.strokeStyle = col; ctx.lineWidth = 2.5; ctx.stroke();
        pts.forEach(p => {
          ctx.beginPath(); ctx.arc(p.x, p.y, 3.8, 0, Math.PI * 2);
          ctx.fillStyle = surface; ctx.fill(); ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.stroke();
        });
      });
    } else {
      const gw = cw / labels.length;
      labels.forEach((_, i) => {
        const gx = pad.l + i * gw;
        if (type === 'stackedBar') {
          const bw = Math.max(8, Math.min(34, gw * 0.62)), bx = gx + (gw - bw) / 2;
          let ay = pad.t + ch;
          datasets.forEach((ds, di) => {
            const bh = (Math.max(0, Number(ds.data[i] || 0)) / maxV) * ch;
            ctx.fillStyle = ds.color || pal[di % pal.length];
            ctx.fillRect(bx, ay - bh, bw, bh);
            ay -= bh;
          });
        } else {
          const cnt = datasets.length, bw = Math.max(5, Math.min(26, (gw * 0.72) / cnt));
          const sx = gx + (gw - bw * cnt) / 2;
          datasets.forEach((ds, di) => {
            const val = Math.max(0, Number(ds.data[i] || 0));
            const bh = (val / maxV) * ch;
            const bx = sx + di * (bw + 2), by = pad.t + ch - bh;
            ctx.fillStyle = ds.color || pal[di % pal.length];
            if (ctx.roundRect) { ctx.beginPath(); ctx.roundRect(bx, by, bw, bh, [4, 4, 0, 0]); ctx.fill(); }
            else ctx.fillRect(bx, by, bw, bh);
            if (showValues && val > 0 && labels.length <= 10 && cnt <= 2) {
              ctx.fillStyle = ink; ctx.textAlign = 'center'; ctx.font = '600 9.5px sans-serif';
              ctx.fillText(compact(val), bx + bw / 2, by - 4);
            }
          });
        }
      });
    }

    const stepX = (type === 'line' || type === 'area') ? (labels.length > 1 ? cw / (labels.length - 1) : cw / 2) : cw / labels.length;
    labels.forEach((lbl, i) => {
      const x = (type === 'line' || type === 'area') ? (labels.length > 1 ? pad.l + i * stepX : pad.l + cw / 2) : pad.l + i * stepX + stepX / 2;
      ctx.save(); ctx.translate(x, pad.t + ch + 13);
      if (labels.length > 5) ctx.rotate(-Math.PI / 5.5);
      ctx.fillStyle = ink; ctx.textAlign = labels.length > 5 ? 'right' : 'center'; ctx.font = '10.5px sans-serif';
      ctx.fillText(lbl.slice(0, 12), 0, 0);
      ctx.restore();
    });
  }

  return { render, PALETTES };
})();

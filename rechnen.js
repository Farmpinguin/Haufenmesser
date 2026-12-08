/* Haufenmesser – Rechenkern (Pabst Precision Farming Kit)
   Volumen eines Haufens aus RTK-Punkten:
   - Fußlinie  -> Grundfläche (Polygon) und Bodenebene (Ausgleichsebene durch die Fußpunkte)
   - Fuß + Oberflächenpunkte -> Dreiecksnetz (Delaunay), nur innerhalb der Fußlinie
   - Volumen = Summe über ein feines Raster: Höhe des Netzes über der Bodenebene × Zellfläche
   Braucht die Bibliothek Delaunator (global oder per require). */
(function(root){
  const R = 6378137, D2R = Math.PI / 180;
  const Del = () => (typeof Delaunator !== 'undefined') ? Delaunator : root.Delaunator;

  // Lat/Lon -> lokale Meter (Ost, Nord) um einen Ursprung
  function toLocal(o, lat, lon){
    return [(lon - o[1]) * D2R * R * Math.cos(o[0] * D2R), (lat - o[0]) * D2R * R];
  }
  function toLatLon(o, x, y){
    return [o[0] + y / R / D2R, o[1] + x / (R * Math.cos(o[0] * D2R)) / D2R];
  }

  // Ausgleichsebene z = a*x + b*y + c (kleinste Quadrate)
  function fitPlane(p){
    if(p.length < 3){ const c = p.reduce((s, q) => s + q[2], 0) / Math.max(p.length, 1); return [0, 0, c]; }
    let sx=0, sy=0, sz=0, sxx=0, syy=0, sxy=0, sxz=0, syz=0; const n = p.length;
    for(const [x, y, z] of p){ sx+=x; sy+=y; sz+=z; sxx+=x*x; syy+=y*y; sxy+=x*y; sxz+=x*z; syz+=y*z; }
    const M = [[sxx, sxy, sx], [sxy, syy, sy], [sx, sy, n]], v = [sxz, syz, sz];
    const det = m => m[0][0]*(m[1][1]*m[2][2]-m[1][2]*m[2][1]) - m[0][1]*(m[1][0]*m[2][2]-m[1][2]*m[2][0]) + m[0][2]*(m[1][0]*m[2][1]-m[1][1]*m[2][0]);
    const D = det(M);
    if(Math.abs(D) < 1e-9) return [0, 0, sz / n];
    const col = (i) => M.map((r, k) => r.map((e, j) => j === i ? v[k] : e));
    return [det(col(0)) / D, det(col(1)) / D, det(col(2)) / D];
  }

  function polyArea(poly){
    let a = 0;
    for(let i = 0, j = poly.length - 1; i < poly.length; j = i++) a += (poly[j][0] + poly[i][0]) * (poly[j][1] - poly[i][1]);
    return Math.abs(a) / 2;
  }
  function inPoly(poly, x, y){
    let c = false;
    for(let i = 0, j = poly.length - 1; i < poly.length; j = i++){
      const [xi, yi] = poly[i], [xj, yj] = poly[j];
      if(((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) c = !c;
    }
    return c;
  }

  /* foot, pts: Arrays [x, y, z] in Metern (z = Bodenhöhe oder Antennenhöhe, Hauptsache gleich behandelt)
     Rückgabe: Volumen, Grundfläche, max. Höhe, Abdeckung, Lücken, Dreiecke fürs 3D */
  function computeHeap(foot, pts, opt = {}){
    const gapDist = opt.gapDist || 2.0;
    if(foot.length < 3) return null;
    const poly = foot.map(p => [p[0], p[1]]);
    const area = polyArea(poly);
    const plane = fitPlane(foot);
    const pz = (x, y) => plane[0] * x + plane[1] * y + plane[2];
    const inside = pts.filter(p => inPoly(poly, p[0], p[1]));
    const all = foot.concat(inside);
    // Dreiecksnetz
    const coords = new Float64Array(all.length * 2);
    all.forEach((p, i) => { coords[2*i] = p[0]; coords[2*i+1] = p[1]; });
    const tri = new (Del())(coords).triangles;
    const tris = [];
    for(let t = 0; t < tri.length; t += 3){
      const a = all[tri[t]], b = all[tri[t+1]], c = all[tri[t+2]];
      const cx = (a[0] + b[0] + c[0]) / 3, cy = (a[1] + b[1] + c[1]) / 3;
      if(inPoly(poly, cx, cy)) tris.push([tri[t], tri[t+1], tri[t+2]]);
    }
    // Raster
    let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
    for(const [x, y] of poly){ minx = Math.min(minx, x); miny = Math.min(miny, y); maxx = Math.max(maxx, x); maxy = Math.max(maxy, y); }
    const cell = opt.cell || Math.max(0.2, Math.sqrt(area / 60000));
    const nx = Math.max(1, Math.ceil((maxx - minx) / cell)), ny = Math.max(1, Math.ceil((maxy - miny) / cell));
    const H = new Float32Array(nx * ny).fill(NaN), IN = new Uint8Array(nx * ny);
    for(let j = 0; j < ny; j++) for(let i = 0; i < nx; i++){
      const x = minx + (i + 0.5) * cell, y = miny + (j + 0.5) * cell;
      if(inPoly(poly, x, y)) IN[j*nx + i] = 1;
    }
    for(const [ia, ib, ic] of tris){
      const A = all[ia], B = all[ib], C = all[ic];
      const den = (B[1] - C[1]) * (A[0] - C[0]) + (C[0] - B[0]) * (A[1] - C[1]);
      if(Math.abs(den) < 1e-12) continue;
      const i0 = Math.max(0, Math.floor((Math.min(A[0], B[0], C[0]) - minx) / cell)), i1 = Math.min(nx - 1, Math.floor((Math.max(A[0], B[0], C[0]) - minx) / cell));
      const j0 = Math.max(0, Math.floor((Math.min(A[1], B[1], C[1]) - miny) / cell)), j1 = Math.min(ny - 1, Math.floor((Math.max(A[1], B[1], C[1]) - miny) / cell));
      for(let j = j0; j <= j1; j++) for(let i = i0; i <= i1; i++){
        const k = j*nx + i; if(!IN[k] || !isNaN(H[k])) continue;
        const x = minx + (i + 0.5) * cell, y = miny + (j + 0.5) * cell;
        const w1 = ((B[1] - C[1]) * (x - C[0]) + (C[0] - B[0]) * (y - C[1])) / den;
        const w2 = ((C[1] - A[1]) * (x - C[0]) + (A[0] - C[0]) * (y - C[1])) / den;
        const w3 = 1 - w1 - w2;
        if(w1 < -1e-9 || w2 < -1e-9 || w3 < -1e-9) continue;
        H[k] = w1 * A[2] + w2 * B[2] + w3 * C[2] - pz(x, y);
      }
    }
    // Abdeckung: Zellen mit einem Messpunkt im Umkreis gapDist
    const bs = gapDist, buckets = new Map();
    const key = (x, y) => Math.floor(x / bs) + ',' + Math.floor(y / bs);
    for(const p of all){ const k = key(p[0], p[1]); (buckets.get(k) || buckets.set(k, []).get(k)).push(p); }
    const near = (x, y) => {
      const bx = Math.floor(x / bs), by = Math.floor(y / bs);
      for(let dx = -1; dx <= 1; dx++) for(let dy = -1; dy <= 1; dy++){
        const b = buckets.get((bx + dx) + ',' + (by + dy)); if(!b) continue;
        for(const p of b) if((p[0] - x) ** 2 + (p[1] - y) ** 2 <= gapDist * gapDist) return true;
      }
      return false;
    };
    let vol = 0, maxH = 0, nIn = 0, nCov = 0;
    const gaps = [], gstep = Math.max(1, Math.round(1 / cell));      // Lücken in ca. 1-m-Raster melden
    for(let j = 0; j < ny; j++) for(let i = 0; i < nx; i++){
      const k = j*nx + i; if(!IN[k]) continue;
      nIn++;
      const h = isNaN(H[k]) ? 0 : Math.max(0, H[k]);
      vol += h * cell * cell; if(h > maxH) maxH = h;
      const x = minx + (i + 0.5) * cell, y = miny + (j + 0.5) * cell;
      if(near(x, y)) nCov++;
      else if(i % gstep === 0 && j % gstep === 0) gaps.push([x, y]);
    }
    return {
      volume: vol, area, maxH, coverage: nIn ? nCov / nIn : 0, gaps, gapCell: gstep * cell,
      plane, nFoot: foot.length, nPts: inside.length, nOutside: pts.length - inside.length,
      mesh: {verts: all.map(p => [p[0], p[1], Math.max(0, p[2] - pz(p[0], p[1]))]), tris}
    };
  }

  function quality(r){
    if(!r) return ['–', ''];
    if(r.nPts === 0) return ['grob (nur Fuß)', 'bad'];
    if(r.coverage >= 0.9 && r.nPts >= 20) return ['gut', 'ok'];
    if(r.coverage >= 0.6 || r.nPts < 20) return ['mittel', 'warn'];
    return ['grob', 'bad'];
  }

  const api = {toLocal, toLatLon, fitPlane, polyArea, inPoly, computeHeap, quality};
  if(typeof module !== 'undefined') module.exports = api; else root.Haufen = api;
})(this);

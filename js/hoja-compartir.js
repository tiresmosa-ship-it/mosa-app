/* =====================================================================
   MOSA System — compartir Auditoría / Hoja de cambio como imagen.
   Arma una imagen (PNG) con el mismo formato del talonario de papel
   (Auditoría de Equipos / Cambio de Neumáticos) usando los datos del
   sistema, y la comparte por el menú del celular (WhatsApp, etc.) o la
   descarga si el dispositivo no puede compartir archivos.

   Uso (desde cualquier pantalla):  abrirHojaCompartir("auditoria", idAuditoria)
                                    abrirHojaCompartir("cambio", idCambio)
   Depende solo de js/supabase.js (sb). Sin librerías ni JSX.
   Para poner el logo: dejar la imagen en HOJA_LOGO_URL.
===================================================================== */
const HOJA_LOGO_URL = null; // ej. "icons/mosa-logo-color.png" cuando esté disponible
const HOJA_AZUL = "#0B2A6F";
const HOJA_GRIS = "#9AA4B8";
const HOJA_FUENTE = "Arial, Helvetica, sans-serif";

/* ---------- utilidades ---------- */
function hojaHora(iso) {
  if (!iso) return "";
  if (/^\d{2}:\d{2}/.test(iso)) return iso.slice(0, 5); // "07:48:55"
  const d = new Date(iso);
  if (isNaN(d)) return "";
  return d.toLocaleTimeString("es-CL", { hour: "2-digit", minute: "2-digit", hour12: false });
}
function hojaFecha(f) {
  if (!f) return "";
  const [y, m, d] = String(f).slice(0, 10).split("-");
  return `${d}-${m}-${y}`;
}
function hojaMinutos(a, b) {
  const p = (h) => { const m = /^(\d{1,2}):(\d{2})/.exec(h || ""); return m ? (+m[1]) * 60 + (+m[2]) : null; };
  const x = p(a), y = p(b);
  if (x == null || y == null) return null;
  let d = y - x; if (d < 0) d += 24 * 60;
  return d;
}
function hojaDuracion(min) {
  if (min == null) return "";
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, "0")} min`;
}
function hojaNombre(u) { return u ? [u.nombre, u.apellido].filter(Boolean).join(" ") : ""; }
function hojaNum(v, dec) { return v == null || v === "" ? "" : (dec != null ? Number(v).toFixed(dec).replace(/\.0$/, "") : String(v)); }

/* ---------- carga de datos ---------- */
async function hojaCargarAuditoria(id) {
  const { data: a, error } = await sb.from("auditorias").select("*").eq("id_auditoria", id).maybeSingle();
  if (error) throw error;
  if (!a) throw new Error("No se encontró la auditoría");
  const [{ data: eq }, { data: mec }, { data: pos }, { data: rec }] = await Promise.all([
    sb.from("equipos").select("*").eq("id_equipo", a.equipo_id).maybeSingle(),
    a.bultero_id ? sb.from("usuarios").select("nombre,apellido").eq("id", a.bultero_id).maybeSingle() : Promise.resolve({ data: null }),
    sb.from("auditoria_posiciones").select("*").eq("auditoria_id", id).order("posicion"),
    sb.from("auditorias_receta").select("creado_en").eq("auditoria_id", id).order("creado_en", { ascending: false }).limit(1)
  ]);
  const posiciones = pos || [];
  // N° de fuego: si la posición no lo guardó, se toma el neumático montado hoy en esa posición.
  if (posiciones.some(p => !p.numero_fuego) && a.equipo_id) {
    const { data: ns } = await sb.from("neumaticos").select("numero_fuego,posicion_actual").eq("equipo_actual", a.equipo_id).eq("estado_actual", "en_uso");
    const porPos = {}; (ns || []).forEach(n => { porPos[n.posicion_actual] = n.numero_fuego; });
    posiciones.forEach(p => { if (!p.numero_fuego && porPos[p.posicion]) p.numero_fuego = porPos[p.posicion]; });
  }
  const fin = (rec && rec[0] && rec[0].creado_en) || (posiciones.length ? posiciones[posiciones.length - 1].creado_en : null);
  return { a, eq, mecanico: hojaNombre(mec), posiciones, inicio: hojaHora(a.creado_en), fin: hojaHora(fin) };
}
async function hojaCargarCambio(id) {
  const { data: c, error } = await sb.from("cambios_neumaticos").select("*").eq("id_cambio", id).maybeSingle();
  if (error) throw error;
  if (!c) throw new Error("No se encontró la hoja de cambio");
  const [{ data: eq }, { data: mec }, { data: det }] = await Promise.all([
    sb.from("equipos").select("*").eq("id_equipo", c.equipo_id).maybeSingle(),
    c.bultero_id ? sb.from("usuarios").select("nombre,apellido").eq("id", c.bultero_id).maybeSingle() : Promise.resolve({ data: null }),
    sb.from("cambio_detalle").select("*").eq("cambio_id", id).order("posicion")
  ]);
  const detalle = det || [];
  const fuegos = [...new Set(detalle.map(d => d.numero_fuego).filter(Boolean))];
  const nmap = {};
  if (fuegos.length) {
    const { data: ns } = await sb.from("neumaticos").select("numero_fuego,marca,modelo,alargadera").in("numero_fuego", fuegos);
    (ns || []).forEach(n => { nmap[n.numero_fuego] = n; });
  }
  return { c, eq, mecanico: hojaNombre(mec), sale: detalle.filter(d => d.tipo === "sale"), entra: detalle.filter(d => d.tipo === "entra"), nmap };
}

/* ---------- dibujo ---------- */
function hojaCanvas(w, h) {
  const k = 2; // nitidez en pantallas de celular
  const cv = document.createElement("canvas");
  cv.width = w * k; cv.height = h * k;
  const x = cv.getContext("2d");
  x.scale(k, k);
  x.fillStyle = "#FFFFFF"; x.fillRect(0, 0, w, h);
  x.textBaseline = "alphabetic";
  return { cv, x };
}
function hojaTexto(x, t, px, py, o) {
  o = o || {};
  x.font = `${o.bold ? "700 " : ""}${o.size || 22}px ${HOJA_FUENTE}`;
  x.fillStyle = o.color || "#111827";
  x.textAlign = o.align || "left";
  let s = String(t == null ? "" : t);
  if (o.max) { while (s.length > 1 && x.measureText(s).width > o.max) s = s.slice(0, -1); }
  x.fillText(s, px, py);
}
function hojaLinea(x, x1, y1, x2, y2, color, ancho) {
  x.strokeStyle = color || "#111827"; x.lineWidth = ancho || 1.5;
  x.beginPath(); x.moveTo(x1, y1); x.lineTo(x2, y2); x.stroke();
}
function hojaImagen(src) {
  return new Promise(res => { if (!src) return res(null); const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = src; });
}
async function hojaEncabezado(x, w, numero, titulo) {
  hojaTexto(x, `N° ${numero || ""}`, 36, 78, { bold: true, size: 40 });
  const logo = await hojaImagen(HOJA_LOGO_URL);
  if (logo) {
    const lh = 70, lw = logo.width * lh / logo.height;
    x.drawImage(logo, w / 2 - lw / 2, 30, lw, lh);
  } else {
    hojaTexto(x, "MOSA", w / 2, 82, { bold: true, size: 70, align: "center", color: "#1F2937" });
  }
  hojaTexto(x, "Implementos, equipamiento y neumáticos", w / 2, 108, { size: 15, align: "center", bold: true, color: "#374151" });
  hojaTexto(x, titulo, w / 2, 168, { bold: true, size: 28, align: "center" });
}
function hojaCampo(x, etiqueta, valor, px, py, ancho) {
  hojaTexto(x, etiqueta, px, py, { size: 20, color: "#374151" });
  const ex = px + 110;
  hojaLinea(x, ex, py + 8, px + ancho, py + 8, "#111827", 1.5);
  hojaTexto(x, valor, ex + 10, py + 2, { size: 26, bold: true, color: HOJA_AZUL, max: ancho - 130 });
}
function hojaPatente(eq) {
  if (!eq) return "";
  return [eq.numero_interno, eq.patente].filter(Boolean).join(" · ");
}

async function hojaDibujarAuditoria(d) {
  const filas = Math.max(13, ...d.posiciones.map(p => p.posicion || 0));
  const W = 900, top = 440, paso = 46, H = top + filas * paso + 150;
  const { cv, x } = hojaCanvas(W, H);
  hojaLinea(x, 0, 0, W, 0, "#D1D5DB", 6);
  await hojaEncabezado(x, W, d.a.numero_auditoria, "AUDITORÍA DE EQUIPOS");
  hojaCampo(x, "EQUIPO", hojaPatente(d.eq), 36, 240, W - 72);
  hojaCampo(x, "KM", d.a.kilometraje != null ? Number(d.a.kilometraje).toLocaleString("es-CL") : "", 36, 296, W - 72);
  hojaCampo(x, "FECHA", hojaFecha(d.a.fecha), 36, 352, W - 72);
  // columnas: n | MM | PSI | N° FUEGO | MODELO
  const col = { n: 70, mm: 120, psi: 300, fuego: 470, modelo: 650 };
  const anc = { mm: 140, psi: 140, fuego: 160, modelo: 220 };
  const yh = top - 14;
  hojaTexto(x, "MM", col.mm + anc.mm / 2, yh, { bold: true, size: 22, align: "center", color: "#374151" });
  hojaTexto(x, "PSI", col.psi + anc.psi / 2, yh, { bold: true, size: 22, align: "center", color: "#374151" });
  hojaTexto(x, "N° FUEGO", col.fuego + anc.fuego / 2, yh, { bold: true, size: 22, align: "center", color: "#374151" });
  hojaTexto(x, "MODELO", col.modelo + anc.modelo / 2, yh, { bold: true, size: 22, align: "center", color: "#374151" });
  const porPos = {}; d.posiciones.forEach(p => { porPos[p.posicion] = p; });
  for (let i = 1; i <= filas; i++) {
    const y = top + i * paso - 12;
    const p = porPos[i];
    hojaTexto(x, i, col.n, y, { size: 21, align: "right", color: "#374151" });
    ["mm", "psi", "fuego", "modelo"].forEach(k => hojaLinea(x, col[k], y + 8, col[k] + anc[k], y + 8, "#111827", 1.2));
    if (p) {
      const mm = p.milimetros != null ? p.milimetros : (p.mm_centro != null ? p.mm_centro : "");
      hojaTexto(x, hojaNum(mm, 1), col.mm + anc.mm / 2, y + 2, { size: 26, bold: true, align: "center", color: HOJA_AZUL });
      hojaTexto(x, hojaNum(p.psi), col.psi + anc.psi / 2, y + 2, { size: 26, bold: true, align: "center", color: HOJA_AZUL });
      hojaTexto(x, p.numero_fuego || "", col.fuego + anc.fuego / 2, y + 2, { size: 24, bold: true, align: "center", color: HOJA_AZUL, max: anc.fuego });
      hojaTexto(x, [p.marca, p.modelo].filter(Boolean).join(" "), col.modelo + 6, y + 2, { size: 19, bold: true, color: HOJA_AZUL, max: anc.modelo + 20 });
    }
  }
  const yp = top + filas * paso + 36;
  hojaLinea(x, 36, yp - 20, W - 36, yp - 20, HOJA_GRIS, 1);
  hojaTexto(x, "Realizada por:", 36, yp + 14, { size: 19, color: "#374151" });
  hojaTexto(x, d.mecanico, 190, yp + 14, { size: 23, bold: true, color: HOJA_AZUL, max: W - 230 });
  const dur = hojaDuracion(hojaMinutos(d.inicio, d.fin));
  hojaTexto(x, `Inicio ${d.inicio || "--:--"}   ·   Fin ${d.fin || "--:--"}${dur ? "   ·   Duración " + dur : ""}`, 36, yp + 58, { size: 20, color: "#374151" });
  return cv;
}

async function hojaDibujarCambio(d) {
  const filas = Math.max(12, d.sale.length, d.entra.length);
  const W = 1560, top = 480, paso = 44, H = top + filas * paso + 250;
  const { cv, x } = hojaCanvas(W, H);
  hojaLinea(x, 0, 0, W, 0, "#D1D5DB", 6);
  await hojaEncabezado(x, W, d.c.numero_cambio, "CAMBIO DE NEUMÁTICOS");
  hojaCampo(x, "Equipo N°", hojaPatente(d.eq), 36, 250, 640);
  hojaCampo(x, "Kilometraje", d.c.kilometraje ? Number(d.c.kilometraje).toLocaleString("es-CL") : "", 36, 306, 640);
  hojaCampo(x, "Fecha", hojaFecha(d.c.fecha), 36, 362, 640);
  const hi = hojaHora(d.c.hora_ingreso), hs = hojaHora(d.c.hora_salida);
  const dur = hojaDuracion(hojaMinutos(hi, hs));
  hojaTexto(x, "Hora ingreso", 900, 250, { size: 20, color: "#374151" });
  hojaLinea(x, 1060, 258, 1300, 258, "#111827", 1.5); hojaTexto(x, hi, 1070, 252, { size: 26, bold: true, color: HOJA_AZUL });
  hojaTexto(x, "Hora salida", 900, 306, { size: 20, color: "#374151" });
  hojaLinea(x, 1060, 314, 1300, 314, "#111827", 1.5); hojaTexto(x, hs, 1070, 308, { size: 26, bold: true, color: HOJA_AZUL });
  hojaTexto(x, "Duración", 900, 362, { size: 20, color: "#374151" });
  hojaLinea(x, 1060, 370, 1300, 370, "#111827", 1.5); hojaTexto(x, dur, 1070, 364, { size: 26, bold: true, color: HOJA_AZUL });

  // tabla: dibuja una caja con encabezados y filas
  function tabla(px, ancho, titulo, cols, filasDatos) {
    hojaTexto(x, titulo, px + ancho / 2, top - 44, { bold: true, size: 22, align: "center" });
    const total = cols.reduce((s, c) => s + c.w, 0);
    let cx = px; const xs = [];
    cols.forEach(c => { xs.push([cx, c.w * ancho / total]); cx += c.w * ancho / total; });
    x.fillStyle = "#EEF1F6"; x.fillRect(px, top - 32, ancho, 32);
    x.strokeStyle = "#111827"; x.lineWidth = 1.5; x.strokeRect(px, top - 32, ancho, 32 + filas * paso);
    cols.forEach((c, i) => hojaTexto(x, c.t, xs[i][0] + xs[i][1] / 2, top - 10, { bold: true, size: 14, align: "center", color: "#374151" }));
    for (let r = 0; r <= filas; r++) hojaLinea(x, px, top + r * paso, px + ancho, top + r * paso, "#111827", 1);
    xs.slice(1).forEach(([vx]) => hojaLinea(x, vx, top - 32, vx, top + filas * paso, "#111827", 1));
    filasDatos.forEach((fila, r) => {
      fila.forEach((v, i) => {
        if (v === "" || v == null || v === false) return;
        hojaTexto(x, v === true ? "X" : v, xs[i][0] + xs[i][1] / 2, top + r * paso + 30, { bold: true, size: 20, align: "center", color: HOJA_AZUL, max: xs[i][1] - 8 });
      });
    });
  }
  const esBaja = (m) => /^retiro/.test(m || "");
  const filaSale = (s) => [s.numero_fuego || "", hojaNum(s.milimetros, 1), hojaNum(s.psi), hojaNum(s.posicion), !esBaja(s.motivo_salida) && !!s.motivo_salida, esBaja(s.motivo_salida), ""];
  const filaEntra = (e) => {
    const n = d.nmap[e.numero_fuego];
    return [e.numero_fuego || "", n ? [n.marca, n.modelo].filter(Boolean).join(" ").trim() : "", hojaNum(e.milimetros, 1), hojaNum(e.psi), hojaNum(e.posicion),
      e.estado === "nuevo", e.estado !== "nuevo" && e.estado !== "recauchado", e.estado === "recauchado"];
  };
  tabla(36, 700, "SALE DEL EQUIPO", [{ t: "N° FUEGO", w: 2 }, { t: "MM", w: 1.3 }, { t: "PSI", w: 1.2 }, { t: "POSICIÓN", w: 1.5 }, { t: "TRABAJO", w: 1.4 }, { t: "BAJA", w: 1.2 }, { t: "REGRAB.", w: 1.4 }], d.sale.map(filaSale));
  tabla(780, 744, "ENTRA AL EQUIPO", [{ t: "N° FUEGO", w: 2 }, { t: "MODELO", w: 2.4 }, { t: "MM", w: 1.1 }, { t: "PSI", w: 1.1 }, { t: "POSIC.", w: 1.3 }, { t: "NUEVO", w: 1.2 }, { t: "TRABAJO", w: 1.4 }, { t: "RECAUCH.", w: 1.4 }], d.entra.map(filaEntra));

  const yb = top + filas * paso + 56;
  const alarg = d.entra.filter(e => d.nmap[e.numero_fuego] && d.nmap[e.numero_fuego].alargadera).length;
  hojaTexto(x, "PSI regulados:", 36, yb, { size: 21, color: "#374151" });
  hojaTexto(x, d.c.psi_regulados ? "Sí" : "No", 200, yb, { size: 24, bold: true, color: HOJA_AZUL });
  hojaTexto(x, "Ruedas torqueadas:", 330, yb, { size: 21, color: "#374151" });
  hojaTexto(x, hojaNum(d.c.ruedas_torqueadas || 0), 540, yb, { size: 24, bold: true, color: HOJA_AZUL });
  hojaTexto(x, "Alargaderas instaladas:", 640, yb, { size: 21, color: "#374151" });
  hojaTexto(x, String(alarg), 900, yb, { size: 24, bold: true, color: HOJA_AZUL });
  hojaTexto(x, "Observaciones:", 36, yb + 50, { size: 21, color: "#374151" });
  hojaLinea(x, 200, yb + 58, W - 36, yb + 58, "#111827", 1.2);
  hojaTexto(x, d.c.observaciones || "", 210, yb + 50, { size: 22, bold: true, color: HOJA_AZUL, max: W - 260 });
  hojaTexto(x, "Atendido por:", 36, yb + 108, { size: 21, color: "#374151" });
  hojaLinea(x, 200, yb + 116, 760, yb + 116, "#111827", 1.2);
  hojaTexto(x, d.mecanico, 210, yb + 108, { size: 24, bold: true, color: HOJA_AZUL, max: 540 });
  return cv;
}

/* ---------- generar / compartir ---------- */
async function hojaGenerar(tipo, id) {
  const d = tipo === "auditoria" ? await hojaCargarAuditoria(id) : await hojaCargarCambio(id);
  const cv = tipo === "auditoria" ? await hojaDibujarAuditoria(d) : await hojaDibujarCambio(d);
  const blob = await new Promise(res => cv.toBlob(res, "image/png"));
  // Nombre del archivo (es lo que aparece en WhatsApp): Hoja-de-cambio-PATENTE-DD-MM
  const patente = String((d.eq && d.eq.patente) || "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  const f = String((tipo === "auditoria" ? d.a.fecha : d.c.fecha) || "").slice(0, 10).split("-");
  const diaMes = f.length === 3 ? `${f[2]}-${f[1]}` : "";
  const nombre = [tipo === "auditoria" ? "Auditoria" : "Hoja-de-cambio", patente, diaMes].filter(Boolean).join("-") + ".png";
  return { cv, blob, nombre };
}

function abrirHojaCompartir(tipo, id, titulo) {
  const fondo = document.createElement("div");
  fondo.style.cssText = "position:fixed;inset:0;z-index:9999;background:rgba(1,26,79,.6);display:flex;align-items:center;justify-content:center;padding:12px;font-family:Arial,sans-serif";
  const caja = document.createElement("div");
  caja.style.cssText = "background:#fff;width:100%;max-width:560px;max-height:94vh;display:flex;flex-direction:column;border-top:4px solid #0195E8";
  caja.innerHTML = `<div style="display:flex;align-items:center;justify-content:space-between;padding:12px 16px;border-bottom:1px solid #DDE3EE">
      <b style="font-size:17px;color:#011A4F">${titulo || (tipo === "auditoria" ? "Compartir auditoría" : "Compartir hoja de cambio")}</b>
      <button data-x style="border:0;background:none;font-size:26px;line-height:1;color:#34466B;width:44px;height:44px;cursor:pointer">×</button></div>
    <div data-body style="flex:1;overflow:auto;padding:12px;background:#F2F5FA;text-align:center;color:#34466B;font-size:15px">Armando la hoja…</div>
    <div style="display:flex;gap:10px;padding:12px;border-top:1px solid #DDE3EE">
      <button data-desc disabled style="flex:1;height:52px;border:2px solid #C9D3E6;background:#fff;color:#0253B0;font-size:16px;font-weight:700;cursor:pointer;opacity:.5">Descargar</button>
      <button data-comp disabled style="flex:2;height:52px;border:0;background:#0253B0;color:#fff;font-size:17px;font-weight:700;cursor:pointer;opacity:.5">Compartir</button></div>`;
  fondo.appendChild(caja); document.body.appendChild(fondo);
  const cerrar = () => fondo.remove();
  caja.querySelector("[data-x]").onclick = cerrar;
  fondo.addEventListener("click", e => { if (e.target === fondo) cerrar(); });
  const cuerpo = caja.querySelector("[data-body]"), bC = caja.querySelector("[data-comp]"), bD = caja.querySelector("[data-desc]");
  hojaGenerar(tipo, id).then(({ blob, nombre }) => {
    const url = URL.createObjectURL(blob);
    cuerpo.innerHTML = `<img src="${url}" style="width:100%;height:auto;display:block;border:1px solid #DDE3EE;background:#fff" alt="Hoja">`;
    const archivo = new File([blob], nombre, { type: "image/png" });
    const puedeCompartir = !!(navigator.canShare && navigator.canShare({ files: [archivo] }));
    bC.textContent = puedeCompartir ? "Compartir (WhatsApp…)" : "Descargar imagen";
    bC.disabled = false; bC.style.opacity = 1;
    if (puedeCompartir) { bD.disabled = false; bD.style.opacity = 1; }
    else bD.style.display = "none";
    const descargar = () => { const a = document.createElement("a"); a.href = url; a.download = nombre; document.body.appendChild(a); a.click(); a.remove(); };
    bD.onclick = descargar;
    bC.onclick = async () => {
      if (!puedeCompartir) return descargar();
      try { await navigator.share({ files: [archivo], title: nombre }); }
      catch (e) { if (e && e.name !== "AbortError") descargar(); }
    };
  }).catch(e => {
    console.error("No se pudo armar la hoja", e);
    cuerpo.innerHTML = `<p style="color:#B42318;padding:16px">No se pudo armar la hoja. Revisá la conexión e intentá de nuevo.</p>`;
  });
}

// Atajo: comparte la auditoría / hoja de cambio MÁS RECIENTE de un equipo.
async function abrirHojaCompartirUltima(tipo, equipoId) {
  try {
    const q = tipo === "auditoria"
      ? sb.from("auditorias").select("id_auditoria").eq("equipo_id", equipoId).order("creado_en", { ascending: false }).limit(1)
      : sb.from("cambios_neumaticos").select("id_cambio").eq("equipo_id", equipoId).order("creado_en", { ascending: false }).limit(1);
    const { data, error } = await q;
    if (error) throw error;
    if (!data || !data[0]) { alert(tipo === "auditoria" ? "Este equipo todavía no tiene auditorías." : "Este equipo todavía no tiene hojas de cambio."); return; }
    abrirHojaCompartir(tipo, data[0].id_auditoria || data[0].id_cambio);
  } catch (e) { console.error(e); alert("No se pudo buscar la hoja. Revisá la conexión."); }
}

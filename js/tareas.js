/* Tareas vinculadas a intervenciones.
   Una tarea elegida con el selector queda como una oracion fija
   ("Reparación en P8 — por clavo"). La accion y la posicion se leen de ese
   mismo texto, asi sobreviven a Pendientes, reasignaciones, etc. sin
   columnas nuevas. Compartido por mecanico.html, admin.html y superadmin.html. */

const TAREA_ACCIONES = [
  { id: "reparacion", label: "Reparación", frase: p => `Reparación en P${p}` },
  { id: "regulacion_psi", label: "Regular PSI", frase: p => `Regulación de PSI en P${p}` },
  { id: "retorqueo", label: "Retorqueo", frase: p => `Retorqueo en P${p}` },
  { id: "rotacion", label: "Rotación", frase: (p, d) => `Rotación de P${p} a P${d}` },
  { id: "giro_neumatico", label: "Giro de cara", frase: p => `Giro de cara en P${p}` },
  { id: "montar_nuevo", label: "Montar nuevo", frase: p => `Montar neumático nuevo en P${p}` },
  { id: "montar_transito", label: "Montar de tránsito", frase: p => `Montar neumático de tránsito en P${p}` },
  { id: "montar_recauchado", label: "Montar recauchado", frase: p => `Montar neumático recauchado en P${p}` },
  { id: "salida_transito", label: "Sacar a tránsito", frase: p => `Envío a tránsito de P${p}` },
  { id: "salida_reparacion", label: "Sacar a reparación", frase: p => `Envío a reparación de P${p}` },
  { id: "retiro", label: "Retiro", frase: p => `Retiro de P${p}` },
  { id: "checkpoint", label: "Checkpoint", frase: p => `Colocar checkpoint en P${p}` },
  { id: "alargadera", label: "Alargadera", frase: p => `Colocar alargadera en P${p}` },
  { id: "otro", label: "Otro" }
];

// Como se nombra lo que falta en el aviso ("Falta la reparación en P4").
const TAREA_FALTA = {
  reparacion: "la reparación", regulacion_psi: "la regulación de PSI", retorqueo: "el retorqueo",
  rotacion: "la rotación", giro_neumatico: "el giro de cara", montar_nuevo: "el montaje del neumático nuevo",
  montar_transito: "el montaje del neumático de tránsito", montar_recauchado: "el montaje del recauchado",
  salida_transito: "la salida a tránsito", salida_reparacion: "la salida a reparación", retiro: "el retiro",
  checkpoint: "el checkpoint", alargadera: "la alargadera"
};

function textoTarea(accion, pos, destino, comentario) {
  const a = TAREA_ACCIONES.find(x => x.id === accion);
  const c = String(comentario || "").trim();
  if (!a || !a.frase) return c;
  return a.frase(pos, destino) + (c ? ` — ${c}` : "");
}

// Devuelve { accion, pos, destino } o null si la tarea es de texto libre.
function leerTarea(texto) {
  const t = String(texto || "");
  for (const a of TAREA_ACCIONES) {
    if (!a.frase) continue;
    const patron = "^" + a.frase("(\\d+)", "(\\d+)") + "(?: — |$)";
    const m = new RegExp(patron).exec(t);
    if (m) return { accion: a.id, pos: parseInt(m[1], 10), destino: m[2] ? parseInt(m[2], 10) : null };
  }
  // Recomendaciones del sistema que tambien son una accion sobre una posicion.
  let m = /^Calibrar presión de aire en P(\d+)/.exec(t);
  if (m) return { accion: "regulacion_psi", pos: parseInt(m[1], 10), destino: null };
  m = /^Colocar checkpoint obligatorio en P(\d+)/.exec(t);
  if (m) return { accion: "checkpoint", pos: parseInt(m[1], 10), destino: null };
  return null;
}

// Una intervencion cumple una tarea si es la misma accion en la misma posicion.
// Sacar el neumatico por retiro tambien cumple las recomendaciones de retiro.
function tareaCoincide(info, accion, pos, destino) {
  if (!info || info.accion !== accion) return false;
  if (accion === "rotacion") {
    return (info.pos === pos && info.destino === destino) || (info.pos === destino && info.destino === pos);
  }
  return info.pos === pos;
}

function mensajeTareaPendiente(info) {
  const donde = info.accion === "rotacion" ? `de P${info.pos} a P${info.destino}` : `en P${info.pos}`;
  const nombre = TAREA_FALTA[info.accion];
  return `Falta ${nombre} ${donde}: la tarea está agregada, pero no hay ninguna intervención registrada para ${nombre} ${donde}.`;
}

/* Selector de tarea: todo se elige tocando. Escrito sin JSX para poder
   cargarlo como script comun en las tres paginas.
   Recibe `equipo`, o `equipoId` y lo busca. onAgregar(texto, info). */
function SelectorTarea({ equipo, equipoId, onAgregar, disabled }) {
  const h = React.createElement;
  const [abierto, setAbierto] = React.useState(false);
  const [eq, setEq] = React.useState(equipo || null);
  const [accion, setAccion] = React.useState(null);
  const [pos, setPos] = React.useState(null);
  const [destino, setDestino] = React.useState(null);
  const [comentario, setComentario] = React.useState("");
  const [guardando, setGuardando] = React.useState(false);

  React.useEffect(() => {
    if (equipo) { setEq(equipo); return; }
    if (!equipoId || !abierto) return;
    let cancelado = false;
    (async () => {
      const { data } = await sb.from("equipos").select("*").eq("id_equipo", equipoId).maybeSingle();
      if (!data) return;
      await precargarConfiguracionesCliente(data.cliente_id);
      if (!cancelado) setEq(data);
    })();
    return () => { cancelado = true; };
  }, [equipo, equipoId, abierto]);

  function limpiar() { setAccion(null); setPos(null); setDestino(null); setComentario(""); }

  const cfg = eq ? axleConfigFor(eq) : null;
  const todas = cfg ? cfg.rows.reduce((l, r) => l.concat(r.positions), []) : [];
  const posiciones = todas.filter(p => {
    if (accion === "giro_neumatico") return ejeTipoDePosicion(cfg, p) === "D";
    if (accion === "alargadera") return esPosicionInterna(cfg, p);
    if (accion === "checkpoint") return !esPosicionInterna(cfg, p);
    return true;
  });
  const esOtro = accion === "otro";
  const completa = esOtro ? !!comentario.trim() : !!(accion && pos != null && (accion !== "rotacion" || destino != null));
  const texto = completa ? textoTarea(accion, pos, destino, comentario) : "";

  async function agregar() {
    if (!completa || guardando) return;
    setGuardando(true);
    try {
      await onAgregar(texto, esOtro ? null : { accion, pos, destino });
      limpiar();
      setAbierto(false);
    } finally { setGuardando(false); }
  }

  const chip = (activo, onClick, contenido, key) => h("button", {
    key, type: "button", onClick,
    className: "normal-case min-h-[44px] min-w-[48px] px-3 rounded-xl border text-[13px] font-bold " + (activo ? "bg-ink text-white border-ink" : "bg-white text-ink border-[#D1D5DB]")
  }, contenido);
  const titulo = t => h("p", { className: "text-[11.5px] font-bold text-muted uppercase mb-1.5 mt-3" }, t);

  if (!abierto) {
    return h("button", {
      type: "button", disabled, onClick: () => setAbierto(true),
      className: "w-full min-h-[44px] rounded-xl border-2 border-dashed border-[#D1D5DB] bg-white text-[13.5px] font-bold text-ink"
    }, "+ Agregar tarea");
  }

  return h("div", { className: "w-full rounded-2xl border border-[#D1D5DB] bg-[#F9FAFB] p-3" },
    titulo("1 · ¿Qué hay que hacer?"),
    h("div", { className: "flex flex-wrap gap-2" },
      TAREA_ACCIONES.map(a => chip(accion === a.id, () => { setAccion(a.id); setPos(null); setDestino(null); }, a.label, a.id))),
    accion && !esOtro ? h(React.Fragment, null,
      titulo(accion === "rotacion" ? "2 · ¿Desde qué posición?" : "2 · ¿En qué posición?"),
      cfg
        ? h("div", { className: "flex flex-wrap gap-2" }, posiciones.map(p => chip(pos === p, () => { setPos(p); if (destino === p) setDestino(null); }, `P${p}`, p)))
        : h("p", { className: "text-[12.5px] text-muted" }, "Cargando posiciones…")
    ) : null,
    accion === "rotacion" && pos != null ? h(React.Fragment, null,
      titulo("¿Hacia qué posición?"),
      h("div", { className: "flex flex-wrap gap-2" }, todas.filter(p => p !== pos).map(p => chip(destino === p, () => setDestino(p), `P${p}`, p)))
    ) : null,
    accion ? h(React.Fragment, null,
      titulo(esOtro ? "2 · Escribí la tarea" : "Comentario (opcional)"),
      h("input", {
        value: comentario, onChange: e => setComentario(e.target.value),
        onKeyDown: e => { if (e.key === "Enter") agregar(); },
        placeholder: esOtro ? "Qué hay que hacer" : "Ej.: por clavo, se colocaron 2 parches",
        className: "w-full h-11 rounded-xl border border-[#D1D5DB] bg-white px-3 text-[14px]"
      })
    ) : null,
    completa ? h("p", { className: "mt-3 rounded-xl bg-white border border-[#D1D5DB] px-3 py-2 text-[14px] font-bold text-ink" }, texto) : null,
    h("div", { className: "grid grid-cols-2 gap-2 mt-3" },
      h("button", { type: "button", onClick: () => { limpiar(); setAbierto(false); }, className: "h-11 rounded-xl border border-[#D1D5DB] bg-white text-[13.5px] font-bold text-ink" }, "Cancelar"),
      h("button", { type: "button", disabled: !completa || guardando || disabled, onClick: agregar, className: "h-11 rounded-xl bg-ink text-white text-[13.5px] font-bold disabled:opacity-40" }, guardando ? "Guardando…" : "Agregar tarea")
    )
  );
}

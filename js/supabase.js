/* =====================================================================
   MOSA System — capa compartida: credenciales, config, utilidades,
   almacenamiento local, capa de datos, motor de sincronización offline
   y toda la lógica de negocio sin JSX. Cargado como <script> clásico
   (sin módulos) antes de cualquier script de página, así que todo lo
   declarado acá queda disponible como global para index.html,
   mecanico.html, admin.html, superadmin.html y cliente.html.

   Nota: el cliente de Supabase se guarda en la variable global `sb`
   (no `supabase`) porque la librería @supabase/supabase-js@2 (UMD, vía
   CDN) ya declara su propio binding global `supabase`, y redeclararlo
   con `const` revienta con "Identifier 'supabase' has already been
   declared" y aborta la carga de todo este script sin ningún error
   visible en pantalla.
===================================================================== */

/* =====================================================================
   CONFIG
===================================================================== */
const SUPABASE_URL = "https://dnbrqjenkiwobzfssxlf.supabase.co";
const SUPABASE_KEY = "sb_publishable_zi1xe8N5H1nx_X6xbb4BjQ_a4eqc6G0";
const CLIENTE_ID_DEFAULT = "la_portada";
const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

const DEFAULT_CFG = {
  psi_delantero: 115, psi_traccion: 95, psi_tolerancia_pct: 5,
  psi_auxilio_tracto: 115, psi_auxilio_semi: 95,
  mm_minimo_tracto: 5, mm_minimo_semi: 3, mm_minimo_auxilio: 5,
  mm_amarillo_tracto: 6, mm_amarillo_semi: 4, mm_rotacion_pct: 20,
  numero_auditoria_inicio: 1, numero_cambio_inicio: 1,
  formula_marca_fuego: "interno+semana+anio+posicion",
  moneda: "CLP",
  meses_vencimiento_auditoria: 6,
  horas_jornada_normal: 9,
  horas_escalada_alerta: 4,
  // Requerimiento 1: medidas rapidas para el selector de Auditoria/HC —
  // guardadas como JSON en config_cliente.valor (clave 'medidas_permitidas'),
  // ver fetchConfig/setConfigValor mas abajo.
  medidas_permitidas: ["295/80R22.5", "11R22.5"],
  // Default true: clientes existentes (La Portada, BYS) sin fila propia en
  // config_cliente siguen viendo el flujo de recauchado sin cambios.
  usa_recauchados: true
};

const TOOLS_CHECKLIST = [
  "Dado 33","Dado 32","Dado 22","Gata","Medidor PSI","Profundímetro",
  "Caimán","Sacatapas","Cuñas","Mangueras","Banquillos","Desmontadora neumática",
  "Extractor de rueda","Conos verdes","Destalonador","Espejo","Barra para montar",
  "Turbina","Copa","Rulín","Marcador Elrick","Inflador","Llave punta corona 16",
  "Atomizador rost off","Sacapepas","Llave punta corona 14","Limpieza taller",
  "Pata de cabra","Multiplicador","Chita","Pistola 1\"","Cadenas","Alicate pequeño"
];

const MARCAS_NEUMATICOS = ["Triangle", "Aeolus", "Roadx", "Windforce", "Goodyear", "Michelin", "Bridgestone", "Pirelli", "Continental", "Otra"];

/* Configuraciones de eje: filas visuales + grupos de rotacion permitidos.
   "ejeTipo" (distinto del "type" usado para psi/mm, que no se toca) clasifica
   cada fila para las reglas de rotacion:
   - "D"  direccional: sin sentido de giro, cambio de lado siempre permitido.
   - "M"  traccional/motriz: banda caluga, sentido de giro obligatorio -> solo
          puede rotar dentro del mismo lado (izq/der), nunca cruzando.
   - "T"  libre/flotante (eje de apoyo o semi): banda lineal, sin sentido de
          giro, se puede rotar libremente dentro del eje sin restriccion de lado.
   - "auxilio": posicion de auxilio del semi, aislada (grupo de una sola posicion).
   En 6x2 el eje motriz (M) y el libre (T) son grupos separados (bloqueado
   cruzar). En 6x4 ambos ejes traseros son motrices (M+M) y comparten un solo
   grupo de rotacion, pero como ambos son ejeTipo "M" igual se exige mismo lado. */
const AXLE_CONFIGS = {
  "4x2": {
    total: 6,
    rows: [
      { label: "D", type: "D", ejeTipo: "D", positions: [1, 2] },
      { label: "T", type: "M", ejeTipo: "M", positions: [3, 4, 5, 6] }
    ],
    groups: [[1, 2], [3, 4, 5, 6]]
  },
  "6x2": {
    total: 10,
    rows: [
      { label: "D", type: "D", ejeTipo: "D", positions: [1, 2] },
      { label: "M", type: "M", ejeTipo: "M", positions: [3, 4, 5, 6] },
      { label: "T", type: "M", ejeTipo: "T", positions: [7, 8, 9, 10] }
    ],
    groups: [[1, 2], [3, 4, 5, 6], [7, 8, 9, 10]]
  },
  "6x4": {
    total: 10,
    rows: [
      { label: "D", type: "D", ejeTipo: "D", positions: [1, 2] },
      { label: "M", type: "M", ejeTipo: "M", positions: [3, 4, 5, 6] },
      { label: "T", type: "M", ejeTipo: "M", positions: [7, 8, 9, 10] }
    ],
    groups: [[1, 2], [3, 4, 5, 6, 7, 8, 9, 10]]
  },
  "semi": {
    total: 13,
    rows: [
      { label: "Eje 1", type: "M", ejeTipo: "T", positions: [1, 2, 3, 4] },
      { label: "Eje 2", type: "M", ejeTipo: "T", positions: [5, 6, 7, 8] },
      { label: "Eje 3", type: "M", ejeTipo: "T", positions: [9, 10, 11, 12] },
      { label: "Auxilio", type: "auxilio", ejeTipo: "auxilio", positions: [13] }
    ],
    groups: [[1, 2, 3, 4], [5, 6, 7, 8], [9, 10, 11, 12], [13]]
  },
  // Cliente ELB: trailers con notacion "N+1" (N ejes de 4 neumaticos + un
  // repuesto aparte, confirmado por el cliente -- "2+1" son 3 ejes = la
  // misma cantidad que "semi" de arriba, no hace falta un key nuevo para
  // ese caso). "1+1" = 2 ejes, "3+1" = 4 ejes.
  "1+1": {
    total: 9,
    rows: [
      { label: "Eje 1", type: "M", ejeTipo: "T", positions: [1, 2, 3, 4] },
      { label: "Eje 2", type: "M", ejeTipo: "T", positions: [5, 6, 7, 8] },
      { label: "Auxilio", type: "auxilio", ejeTipo: "auxilio", positions: [9] }
    ],
    groups: [[1, 2, 3, 4], [5, 6, 7, 8], [9]]
  },
  "3+1": {
    total: 17,
    rows: [
      { label: "Eje 1", type: "M", ejeTipo: "T", positions: [1, 2, 3, 4] },
      { label: "Eje 2", type: "M", ejeTipo: "T", positions: [5, 6, 7, 8] },
      { label: "Eje 3", type: "M", ejeTipo: "T", positions: [9, 10, 11, 12] },
      { label: "Eje 4", type: "M", ejeTipo: "T", positions: [13, 14, 15, 16] },
      { label: "Auxilio", type: "auxilio", ejeTipo: "auxilio", positions: [17] }
    ],
    groups: [[1, 2, 3, 4], [5, 6, 7, 8], [9, 10, 11, 12], [13, 14, 15, 16], [17]]
  },
  // Cliente ELB: grua horquilla (1 equipo, C-GH01) -- 4 neumaticos adelante +
  // 2 atras, y el eje trasero TAMBIEN tiene direccion (comun en gruas
  // horquilla para maniobrar en espacios chicos), asi que ninguno de los 2
  // ejes es "traccion" en el sentido de un camion -- ambos se tratan como
  // tipo D (mismo objetivo de PSI, psi_delantero). Key distinta a "4x2" a
  // proposito: un TRACTO comun con esa config es 2 delantero + 4 traccion,
  // el layout opuesto -- si se reusara la key existente, un 4x2 real de
  // otro cliente heredaria mal el layout de la grua (y viceversa).
  "4x2-grua": {
    total: 6,
    rows: [
      { label: "Eje 1", type: "D", ejeTipo: "D", positions: [1, 2, 3, 4] },
      { label: "Eje 2", type: "D", ejeTipo: "D", positions: [5, 6] }
    ],
    groups: [[1, 2, 3, 4], [5, 6]]
  },
  // Cliente ELB: Moffet (camion pluma HIAB) de 3 ruedas -- 2 traccionales
  // adelante (pos 1-2) y 1 direccional atras (pos 3). Presion fija de 55 PSI
  // en las 3 (psiFijo = objetivo y tambien maximo permitido al cargar).
  "moffet-3r": {
    total: 3,
    psiFijo: 55,
    rows: [
      { label: "Eje 1", type: "M", ejeTipo: "M", positions: [1, 2] },
      { label: "D", type: "D", ejeTipo: "D", positions: [3] }
    ],
    groups: [[1, 2], [3]]
  }
};
// Fix ELB: antes, un equipo tipo SEMI SIEMPRE caia en el layout fijo de 13
// posiciones sin importar lo que tuviera en configuracion_ejes -- estaba bien
// mientras el unico semi fuera "3 ejes + auxilio", pero ELB tiene trailers
// con distinta cantidad de ejes (1+1=9, 3+1=17). Ahora se prioriza el
// lookup directo por configuracion_ejes (si matchea una config real, se usa
// esa) y recien si no matchea nada cae al comportamiento viejo por tipo.
// Requerimiento: Configuraciones de Flota dinamicas por cliente (tabla
// configuraciones_equipos), en vez de depender solo de AXLE_CONFIGS
// hardcodeado. Compatibilidad: los slugs tradicionales de La Portada
// (4x2/6x2/6x4/semi) y los de ELB (1+1/3+1/4x2-grua) siguen resolviendo
// EXACTAMENTE igual via AXLE_CONFIGS (chequeado primero, sin cambios); las
// configuraciones nuevas creadas desde Admin > Configuracion > "Configuraciones
// de Flota" se resuelven desde este cache, cargado por cliente al entrar a la
// app (ver precargarConfiguracionesCliente).
const CONFIGURACIONES_CACHE = {}; // clienteId -> { slug: {total, rows, groups} }
// Convierte una fila de configuraciones_equipos (ejes: [{eje,tipo}], auxiliares)
// en el mismo formato {total, rows, groups} que ya usan AxleMap/evaluarPosicion/
// etc. -- por eso no hizo falta tocar el motor de dibujo del mapa (mecanico.html
// AxleMap ya lee cfg.rows de forma generica).
function construirAxleConfigDesdeDB(row) {
  const ejes = Array.isArray(row.ejes) ? row.ejes : [];
  const rows = [];
  const groups = [];
  let pos = 1;
  ejes.forEach((e, i) => {
    const esDireccional = e.tipo === "direccional";
    const n = esDireccional ? 2 : 4;
    const positions = Array.from({ length: n }, (_, k) => pos + k);
    pos += n;
    // ejeTipo (regla de rotacion): direccional siempre "D". Traccion/dual en
    // un trailer/chasis rueda libre sin sentido fijo ("T", igual que semi/ELB);
    // en un tractor es motriz con sentido de giro fijo ("M", igual que 4x2/6x2/6x4).
    const ejeTipo = esDireccional ? "D" : (row.categoria === "trailer" ? "T" : "M");
    // Requerimiento: "Tiene Autoinflado" por eje (Admin > Configuraciones de
    // Flota) -- se propaga tal cual desde configuraciones_equipos.ejes[i].autoinflado
    // (default false para configuraciones viejas que todavia no tienen el campo).
    rows.push({ label: esDireccional ? "D" : `Eje ${e.eje != null ? e.eje : i + 1}`, type: esDireccional ? "D" : "M", ejeTipo, positions, autoinflado: !!e.autoinflado });
    groups.push(positions);
  });
  const auxiliares = row.auxiliares || 0;
  // Requerimiento: todos los auxiliares/repuestos van en UN SOLO eje/fila
  // (no una fila separada por cada uno) -- mismo criterio visual que un eje
  // de ruedas normal, solo que con la cantidad exacta configurada.
  if (auxiliares > 0) {
    const positions = Array.from({ length: auxiliares }, (_, i) => pos + i);
    pos += auxiliares;
    // Los auxiliares/repuestos no tienen configuracion de autoinflado propia
    // en esta iteracion (solo se pide "por Eje" -- ver ConfiguracionEquipoModal
    // en admin.html), quedan siempre en false.
    rows.push({ label: "Auxilio", type: "auxilio", ejeTipo: "auxilio", positions, autoinflado: false });
    groups.push(positions);
  }
  return { total: pos - 1, rows, groups };
}
// Se llama una vez por cliente activo (mecanico.html al confirmar empresa,
// admin.html al cambiar el filtro de empresa) para que axleConfigFor pueda
// resolver configuraciones dinamicas de forma SINCRONICA despues (igual que
// ya se hace con el cache de equipos/cfg, ver LS.equipos/LS.cfg mas abajo).
async function precargarConfiguracionesCliente(clienteId) {
  if (!clienteId) return;
  const { data, error } = await sb.from("configuraciones_equipos").select("*").eq("cliente_id", clienteId).eq("activo", true);
  if (error) { console.error("No se pudieron cargar las configuraciones de flota", error); return; }
  const map = {};
  (data || []).forEach(row => { map[row.slug] = construirAxleConfigDesdeDB(row); });
  CONFIGURACIONES_CACHE[clienteId] = map;
}
// Requerimiento: Cantidad de Ruedas de Auxilio/Repuesto configurable POR
// EQUIPO (exclusivo de Semirremolques, 0 a 4, default 1) -- pisa lo que
// traiga la Configuracion de Flota base (esa sigue siendo un esquema
// COMPARTIDO entre varios equipos; este override es la excepcion puntual de
// UN equipo puntual). Reconstruye las filas/posiciones desde cero: las filas
// que no son de auxilio conservan exactamente la misma cantidad de
// posiciones y el mismo orden que ya tenian (asi que sus numeros de posicion
// NO cambian -- no rompe neumaticos.posicion_actual ya guardados), solo se
// reemplaza el bloque final de auxilios por la cantidad configurada.
function aplicarAuxiliaresOverride(cfg, cantAuxilios) {
  if (cantAuxilios == null) return cfg;
  const rowsSinAux = cfg.rows.filter(r => r.type !== "auxilio");
  let pos = 1;
  const rows = rowsSinAux.map(r => {
    const positions = r.positions.map((_, i) => pos + i);
    pos += r.positions.length;
    return { ...r, positions };
  });
  const groups = rows.map(r => r.positions);
  // Requerimiento: todos los auxiliares van en UN SOLO eje/fila (no una fila
  // separada por cada uno) -- mismo criterio visual que un eje de ruedas
  // normal, con la cantidad exacta configurada en esa unica fila.
  if (cantAuxilios > 0) {
    const positions = Array.from({ length: cantAuxilios }, (_, i) => pos + i);
    pos += cantAuxilios;
    rows.push({ label: "Auxilio", type: "auxilio", ejeTipo: "auxilio", positions, autoinflado: false });
    groups.push(positions);
  }
  return { total: pos - 1, rows, groups };
}
function axleConfigFor(equipo) {
  if (!equipo) return AXLE_CONFIGS["4x2"];
  const slug = equipo.configuracion_ejes;
  let base;
  if (slug && AXLE_CONFIGS[slug]) base = AXLE_CONFIGS[slug];
  else {
    const dinamicas = CONFIGURACIONES_CACHE[equipo.cliente_id];
    base = (slug && dinamicas && dinamicas[slug]) ? dinamicas[slug] : (equipo.tipo === "SEMI" ? AXLE_CONFIGS["semi"] : AXLE_CONFIGS["4x2"]);
  }
  if (equipo.tipo === "SEMI" && equipo.cant_auxilios != null) return aplicarAuxiliaresOverride(base, equipo.cant_auxilios);
  return base;
}
// Requerimiento: Bases por cliente -- equipos de la base elegida. baseId vacio
// o "todas" = sin filtro. Los equipos que todavia no tienen base asignada
// (base_id null) se muestran en TODAS las bases en vez de desaparecer, asi
// nadie queda sin poder trabajar mientras se termina de cargar la asignacion.
function equiposDeBase(equipos, baseId) {
  if (!baseId || baseId === "todas") return equipos;
  return (equipos || []).filter(e => !e.base_id || e.base_id === baseId);
}
// Requerimiento: validaciones preventivas de carga (evitar errores de tipeo).
// Limites absolutos y regla de desvio de PSI vs el ideal de la faena. Devuelven
// { nivel: "error" | "warn", msg } o null si el valor esta bien (o vacio, que
// ya lo controla el "campo obligatorio" de cada formulario).
//   error = rojo, NO deja avanzar hasta corregir
//   warn  = amarillo, avisa pero deja avanzar
const LIMITES_CARGA = { mmMax: 23, psiMax: 150, psiDesvioPct: 25 };
function validarMM(valor, anterior, opts) {
  if (valor === "" || valor == null) return null;
  const o = opts || {};
  const v = parseFloat(valor);
  if (isNaN(v)) return null;
  if (v < 0) return { nivel: "error", msg: "El valor no puede ser negativo." };
  if (v > LIMITES_CARGA.mmMax) return { nivel: "error", msg: `Máximo ${LIMITES_CARGA.mmMax} mm — revisá el número que ingresaste.` };
  if (anterior != null && !o.permitirMayor) {
    const a = Math.round(parseFloat(anterior) * 100) / 100;
    const n = Math.round(v * 100) / 100;
    if (!isNaN(a)) {
      if (n > a) return { nivel: "error", msg: `No puede ser mayor al último valor cargado de este neumático (${a} mm): un neumático no recupera profundidad.` };
      if (n === a && !o.sinAvisoIgual) return { nivel: "warn", msg: `Es igual al último valor cargado de este neumático (${a} mm). Verificá que lo mediste de nuevo.` };
    }
  }
  return null;
}
function validarPSI(valor, objetivo, maxFijo) {
  if (valor === "" || valor == null) return null;
  const v = parseFloat(valor);
  if (isNaN(v)) return null;
  if (v < 0) return { nivel: "error", msg: "El valor no puede ser negativo." };
  if (maxFijo && v > maxFijo) return { nivel: "error", msg: `Máximo ${maxFijo} PSI para este equipo — revisá el número que ingresaste.` };
  if (v > LIMITES_CARGA.psiMax) return { nivel: "error", msg: `Máximo ${LIMITES_CARGA.psiMax} PSI — revisá el número que ingresaste.` };
  if (objetivo != null && objetivo > 0) {
    if (v > objetivo * (1 + LIMITES_CARGA.psiDesvioPct / 100)) {
      return { nivel: "error", msg: `Supera en más de ${LIMITES_CARGA.psiDesvioPct}% el PSI ideal (${objetivo}). Revisá el valor.` };
    }
    // Por debajo del ideal puede ser real (pinchazo, perdida de aire): se
    // avisa pero no se bloquea, para no impedir registrar un neumatico bajo.
    if (v < objetivo * (1 - LIMITES_CARGA.psiDesvioPct / 100)) {
      return { nivel: "warn", msg: `Está más de ${LIMITES_CARGA.psiDesvioPct}% por debajo del PSI ideal (${objetivo}). Confirmá que es correcto.` };
    }
  }
  return null;
}
// Kilometraje: tope absoluto (la columna es integer: un valor desmedido, ej.
// 4564641232, hace que Supabase rechace el registro y quede trabado en la cola
// offline) y aviso amarillo si el salto contra el ultimo km es muy grande.
LIMITES_CARGA.kmMax = 3000000;
LIMITES_CARGA.kmSaltoAviso = 20000;
function validarKm(valor, anterior) {
  if (valor === "" || valor == null) return null;
  const v = parseInt(valor, 10);
  if (isNaN(v)) return null;
  if (v < 0) return { nivel: "error", msg: "El valor no puede ser negativo." };
  if (v > LIMITES_CARGA.kmMax) return { nivel: "error", msg: `Máximo ${LIMITES_CARGA.kmMax.toLocaleString("es-CL")} km — revisá el número que ingresaste.` };
  if (anterior != null && v - anterior > LIMITES_CARGA.kmSaltoAviso) {
    return { nivel: "warn", msg: `Son ${(v - anterior).toLocaleString("es-CL")} km más que el último registro (${Number(anterior).toLocaleString("es-CL")}). Verificá el odómetro.` };
  }
  return null;
}
// Ultimo mm / psi registrados de un neumatico (neumaticos.milimetros/psi_actual).
// null si el neumatico no existe o nunca se midio.
async function fetchUltimosValoresNeumatico(clienteId, numeroFuego) {
  if (!clienteId || !numeroFuego) return null;
  try {
    const { data, error } = await sb.from("neumaticos").select("milimetros,psi_actual").eq("cliente_id", clienteId).eq("numero_fuego", numeroFuego).maybeSingle();
    if (error || !data) return null;
    return { mm: data.milimetros != null ? data.milimetros : null, psi: data.psi_actual != null ? data.psi_actual : null };
  } catch (e) { return null; }
}
function posType(cfg, pos) {
  const row = cfg.rows.find(r => r.positions.includes(pos));
  return row ? row.type : "M";
}
// Requerimiento: "Tiene Autoinflado" por eje -- true si el eje al que
// pertenece esa posicion tiene la presion regulada automaticamente (no
// requiere ni admite calibracion manual). Usado para ocultar/omitir PSI en
// Auditoria/Instructivo/HC (mecanico.html) y en el motor de reglas
// (evaluarPosicion, generarRecomendaciones, mas abajo).
function tieneAutoinflado(cfg, pos) {
  const row = cfg.rows.find(r => r.positions.includes(pos));
  return !!(row && row.autoinflado);
}
function ejeTipoDePosicion(cfg, pos) {
  const row = cfg.rows.find(r => r.positions.includes(pos));
  return row ? row.ejeTipo : "M";
}
// Tipo de neumatico esperado en una posicion, segun configuracion_ejes del
// equipo (HC-2, y Fix 5: catalogo marcas_modelos_cliente). null = sin
// restriccion (SEMI o eje auxilio). Movida a supabase.js desde mecanico.html
// para que construirYGuardarAuditoria (Fix 5) tambien pueda usarla.
function tipoNeumaticoEsperado(equipo, axleCfg, pos) {
  if (equipo.tipo === "SEMI") return null;
  const ejeTipo = ejeTipoDePosicion(axleCfg, pos);
  if (ejeTipo === "auxilio") return null;
  if (ejeTipo === "D") return "direccional";
  if (ejeTipo === "T") return "eje_libre";
  return "traccional";
}
// Bug 1 (auditoria)/Bug 2 (HC): tipo real a grabar en neumaticos.tipo cuando
// se registra o monta un neumatico, inferido de la posicion + configuracion
// de ejes del equipo. A diferencia de tipoNeumaticoEsperado (que devuelve
// null para SEMI/auxilio porque ahi no hay restriccion que validar), este
// siempre devuelve un tipo real -- SEMI/auxilio son 'traccional' por defecto.
function inferirTipoNeumatico(equipo, axleCfg, pos) {
  if (equipo.tipo === "SEMI") return "traccional";
  const ejeTipo = ejeTipoDePosicion(axleCfg, pos);
  if (ejeTipo === "D") return "direccional";
  if (ejeTipo === "T") return "eje_libre";
  return "traccional";
}
// Lado (izq/der) de una posicion dentro de SU propia fila: primera mitad de
// row.positions = izquierda, segunda mitad = derecha. Se usa solo para
// validar ejes traccionales (ejeTipo "M"), que no pueden cambiar de lado.
function ladoDePosicion(cfg, pos) {
  const row = cfg.rows.find(r => r.positions.includes(pos));
  if (!row) return null;
  const idx = row.positions.indexOf(pos);
  const mitad = Math.ceil(row.positions.length / 2);
  return idx < mitad ? "izq" : "der";
}
// Alargadera (extensor de valvula): solo tiene sentido en el neumatico
// INTERNO de una rueda doble (dupla) -- el externo se regula directo, sin
// extensor. Una fila de eje es "dupla" cuando tiene 4 posiciones (2 duplas,
// una por lado); los 2 internos son los del medio de la fila (indices 1 y 2).
// Para 4x2/6x2/6x4 esto da exactamente [4,5] en el eje tractor y [8,9] en el
// segundo eje trasero (6x2/6x4) -- coincide con la matriz pedida. Para semi
// (filas de a 4 por eje: [1,2,3,4],[5,6,7,8],[9,10,11,12]) da [2,3,6,7,10,11].
// Las filas D (direccional, 2 posiciones) y auxilio (1 posicion) nunca son duplas.
function esPosicionInterna(axleCfg, pos) {
  const row = axleCfg && axleCfg.rows.find(r => r.positions.includes(pos));
  if (!row || row.positions.length !== 4) return false;
  const idx = row.positions.indexOf(pos);
  return idx === 1 || idx === 2;
}

/* =====================================================================
   UTILIDADES
===================================================================== */
function cx(...xs) { return xs.filter(Boolean).join(" "); }
function pad2(n) { n = String(n); return n.length < 2 ? "0" + n : n; }
function todayISO() {
  const d = new Date();
  return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
}
function nowHM() { const d = new Date(); return pad2(d.getHours()) + ":" + pad2(d.getMinutes()) + ":" + pad2(d.getSeconds()); }
// Persistencia estricta de kilometraje por 8hs (independiente de si se hizo
// algun cambio en la HC o no): mientras el registro este vigente, no se
// vuelve a pedir el km al reabrir/refrescar la HC de este equipo.
const KM_TTL_MS = 8 * 60 * 60 * 1000;
function leerKmGuardado(equipoId) {
  try {
    const raw = localStorage.getItem("mosa_km_" + equipoId);
    if (!raw) return null;
    const obj = JSON.parse(raw);
    if (!obj || obj.km_registrados == null || !obj.timestamp_km) return null;
    if (Date.now() - obj.timestamp_km >= KM_TTL_MS) { localStorage.removeItem("mosa_km_" + equipoId); return null; }
    return obj.km_registrados;
  } catch (e) { return null; }
}
function guardarKm(equipoId, km) {
  try { localStorage.setItem("mosa_km_" + equipoId, JSON.stringify({ equipo_id: equipoId, km_registrados: km, timestamp_km: Date.now() })); } catch (e) {}
}
// Bug 6: formateo de fechas/horas guardadas en Supabase a hora local de
// Chile, en formato DD/MM/YYYY y 24hs — no AM/PM ni YYYY-MM-DD crudo.
// Ojo: las columnas `date` puras (ej. auditorias.fecha/cierre_dia.fecha,
// strings "YYYY-MM-DD" sin hora) YA estan en la fecha local del mecanico
// (las genera todayISO() del lado del cliente) — parsearlas con `new Date()`
// las interpretaria como medianoche UTC y, al convertir a America/Santiago,
// las correria un dia para atras. Por eso formatFecha detecta si el string
// trae hora (timestamptz real, ej. creado_en) o es solo fecha, y solo aplica
// conversion de timezone en el primer caso.
function formatFecha(fechaISO) {
  if (!fechaISO) return "";
  const soloFecha = typeof fechaISO === "string" && !fechaISO.includes("T");
  const d = soloFecha ? new Date(fechaISO + "T00:00:00") : new Date(fechaISO);
  if (isNaN(d.getTime())) return "";
  // en-CA con timeZone da siempre YYYY-MM-DD sin importar locale/ICU del
  // navegador (toLocaleDateString con "es-CL" a veces devuelve DD-MM-YYYY
  // con guiones en vez de barras segun el build) — se arman las barras a mano.
  const opts = { year: "numeric", month: "2-digit", day: "2-digit" };
  if (!soloFecha) opts.timeZone = "America/Santiago";
  const [anio, mes, dia] = d.toLocaleDateString("en-CA", opts).split("-");
  return `${dia}/${mes}/${anio}`;
}
function formatHora(fechaISO) {
  if (!fechaISO) return "";
  const d = new Date(fechaISO);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("en-GB", { timeZone: "America/Santiago", hour: "2-digit", minute: "2-digit", hour12: false });
}
function formatFechaHora(fechaISO) {
  if (!fechaISO) return "";
  return `${formatFecha(fechaISO)} ${formatHora(fechaISO)}`;
}
function formatDateLong(iso) {
  const dias = ["Domingo","Lunes","Martes","Miércoles","Jueves","Viernes","Sábado"];
  const meses = ["enero","febrero","marzo","abril","mayo","junio","julio","agosto","septiembre","octubre","noviembre","diciembre"];
  const d = iso ? new Date(iso + "T00:00:00") : new Date();
  return `${dias[d.getDay()]}, ${d.getDate()} de ${meses[d.getMonth()]}`;
}
function isoWeek(date) {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
}
function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, c => {
    const r = Math.random() * 16 | 0, v = c === "x" ? r : (r & 0x3 | 0x8);
    return v.toString(16);
  });
}
// Bug reportado: tocar el checkbox de una tarea tildaba/destildaba VARIAS a
// la vez en la Hoja de Cambio. Causa: generarRecomendaciones armaba antes
// ids deterministicos por posicion/eje ("cambiar_"+pos, "rot_"+i, etc. --
// ya corregido para auditorias NUEVAS, ver generarRecomendaciones), pero
// las auditorias/instructivos ya guardados de ANTES de ese fix siguen
// teniendo esos ids viejos en su JSON (posiciones_alerta.recomendaciones),
// que no se regenera solo -- si dos tareas de ese checklist compartian el
// mismo id viejo, React (por la key) y los handlers (x.id === c.id) las
// trataban como una sola. Esta funcion se llama al armar CUALQUIER
// checklist desde datos guardados, y le asigna un id nuevo a cualquier
// item cuyo id ya aparecio antes en el mismo array.
function dedupeChecklistIds(checklist) {
  const vistos = new Set();
  return checklist.map(c => {
    if (c.id == null || vistos.has(c.id)) return { ...c, id: uuid() };
    vistos.add(c.id);
    return c;
  });
}
async function sha256Hex(text) {
  const enc = new TextEncoder().encode(text);
  const buf = await crypto.subtle.digest("SHA-256", enc);
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, "0")).join("");
}
function generarFuegoLaPortada(numeroInterno, posicion, fecha) {
  const d = fecha ? new Date(fecha + "T00:00:00") : new Date();
  const semana = pad2(isoWeek(d));
  const anio = pad2(d.getFullYear() % 100);
  return `${numeroInterno || "0"}${semana}${anio}${posicion}`;
}

/* =====================================================================
   ALMACENAMIENTO LOCAL (sesion, turno, cola offline)
===================================================================== */
const LS = {
  session: "mosa_session",
  turno: "mosa_turno",
  queue: "mosa_queue",
  cfg: (cid) => `mosa_cfg_${cid}`,
  equipos: (cid) => `mosa_equipos_${cid}`
};
function getSession() { try { return JSON.parse(localStorage.getItem(LS.session) || "null"); } catch (e) { return null; } }
function setSession(s) { localStorage.setItem(LS.session, JSON.stringify(s)); }
function clearSession() { localStorage.removeItem(LS.session); localStorage.removeItem(LS.turno); }
function getTurno() { try { return JSON.parse(localStorage.getItem(LS.turno) || "null"); } catch (e) { return null; } }
function setTurno(t) { localStorage.setItem(LS.turno, JSON.stringify(t)); }

function getQueue() { try { return JSON.parse(localStorage.getItem(LS.queue) || "[]"); } catch (e) { return []; } }
function setQueue(q) { localStorage.setItem(LS.queue, JSON.stringify(q)); window.dispatchEvent(new Event("mosa-queue-changed")); }
function pushQueue(item) { const q = getQueue(); q.push(item); setQueue(q); }
function removeFromQueue(id) { setQueue(getQueue().filter(x => x.id !== id)); }

function getCache(key, fallback) { try { return JSON.parse(localStorage.getItem(key) || "null") || fallback; } catch (e) { return fallback; } }
function setCache(key, val) { localStorage.setItem(key, JSON.stringify(val)); }

/* =====================================================================
   CAPA DE DATOS
===================================================================== */
const db = {
  async login(usuario, passwordHash) {
    const { data, error } = await sb.from("usuarios").select("*")
      .eq("usuario", usuario).eq("password_hash", passwordHash).eq("activo", true).maybeSingle();
    if (error) throw error;
    return data;
  },
  async fetchUsuario(id) {
    const { data, error } = await sb.from("usuarios").select("*").eq("id", id).maybeSingle();
    if (error) throw error;
    return data;
  },
  async fetchCliente(clienteId) {
    const { data, error } = await sb.from("clientes").select("*").eq("id_cliente", clienteId).maybeSingle();
    if (error) throw error;
    return data;
  },
  // Requerimiento: Configuraciones de Flota (esquemas de ejes) por cliente.
  // soloActivas=false se usa en Admin > Configuracion (gestion) para poder
  // ver y reactivar las deshabilitadas; el selector de "Nuevo equipo" y el
  // cache de axleConfigFor siempre piden solo las activas.
  async fetchConfiguracionesEquipos(clienteId, soloActivas = true) {
    let q = sb.from("configuraciones_equipos").select("*").eq("cliente_id", clienteId);
    if (soloActivas) q = q.eq("activo", true);
    const { data, error } = await q.order("categoria").order("nombre");
    if (error) throw error;
    return data || [];
  },
  async guardarConfiguracionEquipo(payload) {
    const { error } = await sb.from("configuraciones_equipos").insert({ id: uuid(), activo: true, creado_en: new Date().toISOString(), ...payload });
    if (error) throw error;
    await precargarConfiguracionesCliente(payload.cliente_id);
  },
  async actualizarConfiguracionEquipo(id, clienteId, patch) {
    const { error } = await sb.from("configuraciones_equipos").update(patch).eq("id", id);
    if (error) throw error;
    await precargarConfiguracionesCliente(clienteId);
  },
  // Requerimiento: Gestion Centralizada de Circuitos/Rutas -- catalogo de
  // rutas por cliente (Admin > Configuracion > "Rutas / Circuitos"),
  // vinculado a cada equipo via equipos.ruta_id. soloActivas=false se usa en
  // la gestion (ABM) para poder ver y reactivar las deshabilitadas; el
  // selector obligatorio del Maestro de Equipos siempre pide solo las activas.
  async fetchRutas(clienteId, soloActivas = true) {
    let q = sb.from("rutas").select("*").eq("cliente_id", clienteId);
    if (soloActivas) q = q.eq("activo", true);
    const { data, error } = await q.order("nombre");
    if (error) throw error;
    return data || [];
  },
  async guardarRuta(payload) {
    const { error } = await sb.from("rutas").insert({ id: uuid(), activo: true, creado_en: new Date().toISOString(), ...payload });
    if (error) throw error;
  },
  async actualizarRuta(id, patch) {
    const { error } = await sb.from("rutas").update(patch).eq("id", id);
    if (error) throw error;
  },
  // Requerimiento: Bases por cliente (ELB: Copiapo/Iquique/Santiago/
  // Antofagasta). soloActivas=false lo usa el maestro de clientes para poder
  // ver y reactivar las deshabilitadas.
  async fetchBases(clienteId, soloActivas = true) {
    let q = sb.from("bases").select("*").eq("cliente_id", clienteId);
    if (soloActivas) q = q.eq("activo", true);
    const { data, error } = await q.order("nombre");
    if (error) throw error;
    return data || [];
  },
  async guardarBase(payload) {
    const { error } = await sb.from("bases").insert({ id: uuid(), activo: true, creado_en: new Date().toISOString(), ...payload });
    if (error) throw error;
  },
  async actualizarBase(id, patch) {
    const { error } = await sb.from("bases").update(patch).eq("id", id);
    if (error) throw error;
  },
  // { usaBases, bases } del cliente, para la app del mecanico: si no hay red
  // (o la tabla todavia no existe) cae a la ultima copia guardada, y si
  // tampoco hay, a "este cliente no usa bases" -- nunca bloquea el flujo normal.
  async fetchBasesCliente(clienteId) {
    const key = `mosa_bases_${clienteId}`;
    try {
      const { data: c, error: e1 } = await sb.from("clientes").select("usa_bases").eq("id_cliente", clienteId).maybeSingle();
      if (e1) throw e1;
      const usaBases = !!(c && c.usa_bases);
      const bases = usaBases ? await db.fetchBases(clienteId, true) : [];
      const res = { usaBases, bases };
      setCache(key, res);
      return res;
    } catch (e) {
      return getCache(key, { usaBases: false, bases: [] });
    }
  },
  async fetchEquipos(clienteId) {
    const { data, error } = await sb.from("equipos").select("*").eq("cliente_id", clienteId).eq("activo", true).order("numero_interno");
    if (error) throw error;
    setCache(LS.equipos(clienteId), data);
    return data;
  },
  async fetchConfig(clienteId) {
    const { data, error } = await sb.from("config_cliente").select("*").eq("cliente_id", clienteId);
    if (error) throw error;
    const map = { ...DEFAULT_CFG };
    const CLAVES_TEXTO = ["formula_marca_fuego", "medida_default", "moneda"];
    const CLAVES_JSON = ["medidas_permitidas"];
    const CLAVES_BOOL = ["usa_recauchados"];
    (data || []).forEach(r => {
      if (CLAVES_JSON.includes(r.clave)) { try { map[r.clave] = JSON.parse(r.valor); } catch (e) { map[r.clave] = DEFAULT_CFG[r.clave]; } return; }
      if (CLAVES_BOOL.includes(r.clave)) { map[r.clave] = r.valor === true || r.valor === "true"; return; }
      const n = parseFloat(r.valor); map[r.clave] = isNaN(n) || CLAVES_TEXTO.includes(r.clave) ? r.valor : n;
    });
    setCache(LS.cfg(clienteId), map);
    return map;
  },
  async setConfigValor(clienteId, clave, valor) {
    const guardado = (typeof valor === "object" && valor !== null) ? JSON.stringify(valor) : String(valor);
    const { error } = await sb.from("config_cliente").upsert(
      { cliente_id: clienteId, clave, valor: guardado }, { onConflict: "cliente_id,clave" });
    if (error) throw error;
  },
  async fetchAlertas(clienteId, mecanicoId) {
    // discrepancia_inventario es una alerta para el Admin (revisa stock del check
    // diario), el mecanico no debe verla en su pantalla de Alertas.
    let q = sb.from("alertas").select("*").eq("cliente_id", clienteId).neq("tipo", "discrepancia_inventario").order("creado_en", { ascending: false }).limit(100);
    if (mecanicoId) q = q.eq("mecanico_id", mecanicoId);
    const { data, error } = await q;
    if (error) throw error;
    return data || [];
  },
  async fetchUltimaAuditoria(equipoId) {
    const { data, error } = await sb.from("auditorias").select("*").eq("equipo_id", equipoId).order("fecha", { ascending: false }).limit(1);
    if (error) throw error;
    return (data && data[0]) || null;
  },
  async fetchAuditoriasHoy(clienteId) {
    const { data, error } = await sb.from("auditorias").select("equipo_id, fecha").eq("fecha", todayISO());
    if (error) throw error;
    return data || [];
  },
  // Estado de auditoria por equipo (para los 6 estados/badges de la lista de
  // equipos, ver equipoAuditEstado mas abajo). Requerimiento: 6 Estados
  // Estrictos de Auditoria --
  //   "abierta" = la ULTIMA auditoria (creado_en) tiene 48hs o menos, punto
  //     (no importa si las lecturas o la HC estan completas o no -- eso es
  //     lo que la distingue de "no_trabajada").
  //   "recetaCerrada" = la Hoja de Cambio de esa ultima auditoria SI se
  //     paso/cerro (auditorias_receta.estado en 'completado'/'parcial' --
  //     ambos solo se graban al tocar "Finalizar hoja de cambio" en
  //     mecanico.html). 'en_proceso' (a medias), 'pendiente' ("Cerrar sin
  //     cambios", nunca entro a la HC) y 'sin_cambio' cuentan como NO
  //     cerrada.
  // Con esos 2 datos, equipoAuditEstado resuelve el resto (no_trabajada/
  // al_dia/pendientes/vencida/sin_auditoria) sin mas queries.
  async fetchEstadoAuditorias(clienteId) {
    const { data: eqs, error: eErr } = await sb.from("equipos").select("id_equipo").eq("cliente_id", clienteId).eq("activo", true);
    if (eErr) throw eErr;
    const equipoIds = (eqs || []).map(e => e.id_equipo);
    if (!equipoIds.length) return {};
    const { data: auds, error } = await sb.from("auditorias").select("id_auditoria,equipo_id,fecha,creado_en,estado").in("equipo_id", equipoIds);
    if (error) throw error;
    const porEquipo = {};
    (auds || []).forEach(a => {
      const cur = porEquipo[a.equipo_id];
      if (!cur || (a.creado_en || "") > (cur.creado_en || "")) porEquipo[a.equipo_id] = a;
    });
    // Se pide el estado de receta de TODAS las ultimas auditorias (no solo
    // las de dentro de 48hs como antes) -- ahora hace falta tambien fuera de
    // esa ventana, para distinguir "no_trabajada" (HC nunca cerrada) de
    // "al_dia"/"pendientes"/"vencida" (HC si cerrada). Una sola query IN
    // para toda la flota, no una por equipo.
    const auditoriaIds = Object.values(porEquipo).map(a => a.id_auditoria);
    const recetaEstadoPorAuditoria = {};
    if (auditoriaIds.length) {
      const { data: recetas } = await sb.from("auditorias_receta").select("auditoria_id,estado").in("auditoria_id", auditoriaIds);
      (recetas || []).forEach(r => { recetaEstadoPorAuditoria[r.auditoria_id] = r.estado; });
    }
    const ahora = Date.now();
    const resultado = {};
    Object.entries(porEquipo).forEach(([equipoId, a]) => {
      const horas = a.creado_en ? (ahora - new Date(a.creado_en).getTime()) / 3600000 : null;
      const abierta = horas != null && horas <= 48;
      const recetaEstado = recetaEstadoPorAuditoria[a.id_auditoria];
      const recetaCerrada = recetaEstado === "completado" || recetaEstado === "parcial";
      resultado[equipoId] = { fecha: a.fecha, estadoAuditoria: a.estado, abierta, recetaCerrada };
    });
    return resultado;
  },
  // Estado de auditoria de UN equipo (usado al elegirlo, para pintar el boton
  // Auditoria en rojo si esta vencida/no trabajada/sin auditoria). Mismo
  // shape que cada entrada de fetchEstadoAuditorias, para que equipoAuditEstado
  // funcione igual en ambos casos.
  async fetchEstadoAuditoriaEquipo(equipoId) {
    const { data: auds, error } = await sb.from("auditorias").select("id_auditoria,fecha,creado_en,estado").eq("equipo_id", equipoId).order("creado_en", { ascending: false }).limit(1);
    if (error) throw error;
    const a = auds && auds[0];
    if (!a) return null;
    const horas = a.creado_en ? (Date.now() - new Date(a.creado_en).getTime()) / 3600000 : null;
    const abierta = horas != null && horas <= 48;
    let recetaCerrada = false;
    try {
      const receta = await db.fetchRecetaPorAuditoria(a.id_auditoria);
      recetaCerrada = !!receta && (receta.estado === "completado" || receta.estado === "parcial");
    } catch (e) { /* sin receta todavia -- queda no cerrada */ }
    return { fecha: a.fecha, estadoAuditoria: a.estado, abierta, recetaCerrada };
  },
  // Instructivo en curso (auditorias_receta.estado='en_proceso') de la auditoria
  // de HOY de este equipo, para retomar la hoja de cambio sin pasar de nuevo
  // por la auditoria.
  async fetchRecetaEnProcesoHoy(equipoId) {
    const { data, error } = await sb.from("auditorias_receta")
      .select("id,auditoria_id,estado,posiciones_alerta,tareas_extra,auditorias!inner(equipo_id,fecha)")
      .eq("auditorias.equipo_id", equipoId).eq("auditorias.fecha", todayISO()).eq("estado", "en_proceso")
      .order("creado_en", { ascending: false }).limit(1);
    if (error) throw error;
    return (data && data[0]) || null;
  },
  // Requerimiento: Validez de Auditoria por 2 dias corridos (48hs) --
  // independiente del periodo de vencimiento configurable por cliente
  // (meses_vencimiento_auditoria, que gobierna Aud. Vencida/Al dia en la
  // lista de equipos, ver equipoAuditEstado). Mira la ULTIMA auditoria del
  // equipo sea cual sea su estado, para poder saltar directo a Ver/Editar
  // Auditoria en vez de arrancar el mapa vacio de nuevo. `esValida`/`abierta`
  // son ahora el mismo dato (dentro de 48hs, ver los 6 Estados Estrictos de
  // Auditoria) -- se mantienen ambos campos en el resultado por compatibilidad
  // con los call-sites existentes.
  async verificarValidezAuditoria(equipoId) {
    const { data, error } = await sb.from("auditorias")
      .select("id_auditoria,fecha,creado_en,estado")
      .eq("equipo_id", equipoId)
      .order("creado_en", { ascending: false }).limit(1);
    if (error) throw error;
    const ult = data && data[0];
    if (!ult || !ult.creado_en) return { esValida: false, abierta: false, horas: null, auditoriaId: null, fecha: null, lecturasCompletas: null };
    const horas = (Date.now() - new Date(ult.creado_en).getTime()) / 3600000;
    const dentro48h = horas <= 48;
    const lecturasCompletas = ult.estado === "completada";
    return { esValida: dentro48h, abierta: dentro48h, horas, auditoriaId: ult.id_auditoria, fecha: ult.fecha, lecturasCompletas };
  },
  // Reconstruye el posData COMPLETO (con el detalle por borde mm_borde_izq/
  // centro/der que PosicionModal necesita para poder editarlo) de una
  // auditoria puntual -- a diferencia de construirPosDataDesdeEquipo (que usa
  // el estado ACTUAL de `neumaticos`, resumido en un solo minMM promedio),
  // esta lee directo auditoria_posiciones de ESA auditoria especifica. Usada
  // por "Ver / Editar Auditoria" (Validez 48hs).
  async fetchPosDataDeAuditoria(auditoriaId) {
    if (!auditoriaId) return {};
    const { data, error } = await sb.from("auditoria_posiciones").select("*").eq("auditoria_id", auditoriaId);
    if (error) throw error;
    const map = {};
    (data || []).forEach(p => {
      if (p.posicion == null) return;
      map[p.posicion] = {
        numero_fuego: p.numero_fuego || "", marca: p.marca || "", modelo: p.modelo || "", medida: "",
        psi: p.psi != null ? String(p.psi) : "",
        mm_borde_izq: p.mm_borde_izq != null ? String(p.mm_borde_izq) : "",
        mm_centro: p.mm_centro != null ? String(p.mm_centro) : "",
        mm_borde_der: p.mm_borde_der != null ? String(p.mm_borde_der) : "",
        tipo_desgaste: p.tipo_desgaste || "normal",
        marca_modelo_no_registrado: false, medida_no_registrada: false,
        url_foto_desgaste_irregular: p.url_foto_desgaste_irregular || null
      };
    });
    return map;
  },
  // Requerimiento 3: receta asociada a una auditoria puntual -- usada por los
  // modales "Ver Recomendaciones" y "Ver Hoja de Cambio en Vivo" del Admin
  // (Actividad en Faena), que ya conocen el auditoria_id via sesiones_trabajo.
  async fetchRecetaPorAuditoria(auditoriaId) {
    if (!auditoriaId) return null;
    const { data, error } = await sb.from("auditorias_receta").select("id,auditoria_id,estado,posiciones_alerta")
      .eq("auditoria_id", auditoriaId).order("creado_en", { ascending: false }).limit(1).maybeSingle();
    if (error) throw error;
    return data;
  },
  // Requerimiento 3: el Admin aprueba/desaprueba o marca prioritaria una
  // recomendacion de la auditoria (read-modify-write sobre posiciones_alerta,
  // mismo patron que el resto de la app para no pisar tareas_diferidas etc.).
  async actualizarRecomendacion(recetaId, recomendacionId, cambios) {
    const { data, error: eFresh } = await sb.from("auditorias_receta").select("posiciones_alerta").eq("id", recetaId).maybeSingle();
    if (eFresh) throw eFresh;
    const pa = (data && data.posiciones_alerta) || {};
    const recs = (Array.isArray(pa.recomendaciones) ? pa.recomendaciones : []).map(r => r.id === recomendacionId ? { ...r, ...cambios } : r);
    const { error } = await sb.from("auditorias_receta").update({ posiciones_alerta: { ...pa, recomendaciones: recs } }).eq("id", recetaId);
    if (error) throw error;
  },
  // Bug 1 (persistencia HC): igual que fetchRecetaEnProcesoHoy pero sin
  // conocer de antemano el equipo — se usa al abrir mecanico.html para
  // detectar automaticamente si este mecanico dejo una hoja de cambio a
  // medias hoy (receta en_proceso) y retomarla sin que tenga que navegar
  // de nuevo hasta el equipo.
  async fetchCambioActivoHoy(mecanicoId) {
    const { data, error } = await sb.from("auditorias_receta")
      .select("id,auditoria_id,estado,posiciones_alerta,tareas_extra,auditorias!inner(equipo_id,fecha,bultero_id)")
      .eq("auditorias.bultero_id", mecanicoId).eq("auditorias.fecha", todayISO()).eq("estado", "en_proceso")
      .order("creado_en", { ascending: false }).limit(1);
    if (error) throw error;
    return (data && data[0]) || null;
  },
  // Fix 6: sesion de HC activa (header ya creado por ensureCambioHeader,
  // hora_salida todavia null) para este equipo+mecanico hoy — si existe y es
  // reciente (<8hs), no hace falta pedir los km de nuevo al reabrir la HC.
  async fetchCambioActivoReciente(equipoId, mecanicoId) {
    const { data, error } = await sb.from("cambios_neumaticos")
      .select("id_cambio,kilometraje,creado_en,hora_ingreso")
      .eq("equipo_id", equipoId).eq("bultero_id", mecanicoId).eq("fecha", todayISO())
      .is("hora_salida", null).order("creado_en", { ascending: false }).limit(1);
    if (error) throw error;
    return (data && data[0]) || null;
  },
  // Fix 3: reconstruye el log de "Movimientos realizados" al retomar una HC
  // (recarga de pagina) desde cambio_detalle (montajes/salidas/rotaciones de
  // ESTA sesion) e intervenciones (psi/retorqueo/foto/reparacion/giro de HOY
  // para este equipo+mecanico, no tienen cambio_id propio). Las rotaciones
  // insertan 2 filas por neumatico movido (sale+entra del MISMO numero_fuego,
  // origen/destino) — un intercambio son 2 pares (4 filas), un movimiento a
  // posicion vacia es 1 par (2 filas). Se arman los pares por fuego primero,
  // y despues se busca el par "opuesto" (mismo origen/destino invertidos)
  // para mostrar el intercambio como una sola linea "pos X ↔ pos Y".
  async fetchMovimientosCambio(cambioId, equipoId, mecanicoId) {
    return db.fetchMovimientosCambioEnFecha(cambioId, equipoId, mecanicoId, todayISO());
  },
  // Igual que fetchMovimientosCambio pero para reconstruir el log de una HC
  // ya cerrada (Historial del equipo en Admin/SuperAdmin) — ahi la fecha no
  // es "hoy" sino la fecha real de esa hoja de cambio.
  async fetchMovimientosCambioEnFecha(cambioId, equipoId, mecanicoId, fecha) {
    const [{ data: cd, error: e1 }, { data: iv, error: e2 }] = await Promise.all([
      sb.from("cambio_detalle").select("*").eq("cambio_id", cambioId).order("creado_en", { ascending: true }),
      sb.from("intervenciones").select("*").eq("equipo_id", equipoId).eq("mecanico_id", mecanicoId).eq("fecha", fecha).order("creado_en", { ascending: true })
    ]);
    if (e1) throw e1;
    if (e2) throw e2;
    const SALIDA_LABEL = { transito: "Tránsito", reparacion: "Reparación", retiro_desgaste: "Retiro (desgaste)", retiro_dano: "Retiro (daño)", retiro_otro: "Retiro (otro)" };
    const ENTRADA_LABEL = { nuevo: "Nuevo", transito: "Tránsito", recauchado: "Recauchado" };
    const rows = cd || [];
    const usados = new Set();
    const items = [];
    // Paso 1: armar pares sale+entra del mismo numero_fuego (una rotacion
    // de un solo neumatico: origen->destino).
    const pares = [];
    rows.forEach(r => {
      if (usados.has(r.id) || r.tipo !== "sale" || r.motivo_salida !== "rotacion") return;
      const pareja = rows.find(r2 => !usados.has(r2.id) && r2.id !== r.id && r2.tipo === "entra" && r2.motivo_salida === "rotacion" && r2.numero_fuego === r.numero_fuego);
      if (pareja) { usados.add(r.id); usados.add(pareja.id); pares.push({ origen: r.posicion, destino: pareja.posicion, creado_en: r.creado_en }); }
    });
    // Paso 2: dos pares con origen/destino invertidos son el mismo intercambio.
    const paresUsados = new Set();
    pares.forEach((p, i) => {
      if (paresUsados.has(i)) return;
      const j = pares.findIndex((p2, i2) => i2 !== i && !paresUsados.has(i2) && p2.origen === p.destino && p2.destino === p.origen);
      if (j !== -1) {
        paresUsados.add(i); paresUsados.add(j);
        items.push({ id: uuid(), creado_en: p.creado_en, texto: `Rotación pos ${p.origen} ↔ pos ${p.destino}` });
      } else {
        paresUsados.add(i);
        items.push({ id: uuid(), creado_en: p.creado_en, texto: `Rotación pos ${p.origen} → pos ${p.destino}` });
      }
    });
    rows.forEach(r => {
      if (usados.has(r.id)) return;
      usados.add(r.id);
      if (r.tipo === "sale") items.push({ id: r.id, creado_en: r.creado_en, texto: `Salida pos ${r.posicion} → ${SALIDA_LABEL[r.motivo_salida] || r.motivo_salida || "-"}`, detalle: `N° fuego: ${r.numero_fuego}` });
      else items.push({ id: r.id, creado_en: r.creado_en, texto: `Entrada pos ${r.posicion} → ${ENTRADA_LABEL[r.estado] || r.estado || "-"}`, detalle: `N° fuego: ${r.numero_fuego}` });
    });
    (iv || []).forEach(v => {
      if (v.tipo === "regulacion_psi") items.push({ id: v.id, creado_en: v.creado_en, texto: `Regulación PSI pos ${v.posicion} → ${v.psi_nuevo} PSI` });
      else if (v.tipo === "retorqueo") items.push({ id: v.id, creado_en: v.creado_en, texto: `Retorqueo pos ${v.posicion}` });
      else if (v.tipo === "checkpoint") items.push({ id: v.id, creado_en: v.creado_en, texto: `Foto pos ${v.posicion} ✓` });
      else if (v.tipo === "reparacion") items.push({ id: v.id, creado_en: v.creado_en, texto: `Reparación pos ${v.posicion}` });
      else if (v.tipo === "giro_neumatico") items.push({ id: v.id, creado_en: v.creado_en, texto: `Giro pos ${v.posicion}` });
    });
    items.sort((a, b) => new Date(a.creado_en) - new Date(b.creado_en));
    return items;
  },
  async fetchEquipoPorId(id) {
    const { data, error } = await sb.from("equipos").select("*").eq("id_equipo", id).maybeSingle();
    if (error) throw error;
    return data;
  },
  // Tareas sin terminar de auditorias anteriores de este equipo (para el modal
  // "Tenes tareas sin terminar" antes de mostrar el instructivo).
  async fetchTareasPendientesAnteriores(equipoId, excluirAuditoriaId) {
    let q = sb.from("auditorias_receta")
      .select("id,auditoria_id,tareas_pendientes,posiciones_alerta,auditorias!inner(id_auditoria,fecha,equipo_id)")
      .eq("auditorias.equipo_id", equipoId).in("estado", ["pendiente", "parcial"])
      .order("fecha", { foreignTable: "auditorias", ascending: false }).limit(3);
    if (excluirAuditoriaId) q = q.neq("auditoria_id", excluirAuditoriaId);
    const { data, error } = await q;
    if (error) throw error;
    return data || [];
  },
  async marcarRecetasSinCambio(ids) {
    if (!ids || !ids.length) return;
    await sb.from("auditorias_receta").update({ estado: "sin_cambio" }).in("id", ids);
  },
  // Catalogo de marcas/modelos del cliente (modal de posicion de la auditoria
  // y Admin > Configuracion > Catalogo de neumaticos). Incluye inactivos: el
  // llamador filtra segun lo que necesite.
  async fetchMarcasModelosCliente(clienteId) {
    const { data, error } = await sb.from("marcas_modelos_cliente").select("*").eq("cliente_id", clienteId).order("marca").order("modelo");
    if (error) throw error;
    return data || [];
  },
  // Instructivos dinamicos (HACER_HOY/PENDIENTE/COMPLETADA): una tarea que se
  // deriva a pendiente (por el mecanico si tiene el permiso, o por el Admin)
  // sale del checklist activo y se guarda en posiciones_alerta.tareas_diferidas
  // de la receta donde vivia -- read-modify-write sobre el JSON, mismo patron
  // que el resto de la app usa para posiciones_alerta (ver resolverDiscrepanciaAuditoria).
  async diferirTareaChecklist(recetaId, tarea) {
    const { data, error: e1 } = await sb.from("auditorias_receta").select("posiciones_alerta").eq("id", recetaId).maybeSingle();
    if (e1) throw e1;
    const pa = (data && data.posiciones_alerta) || {};
    const diferidas = Array.isArray(pa.tareas_diferidas) ? pa.tareas_diferidas : [];
    const nueva = { ...tarea, estado: "PENDIENTE" };
    const { error: e2 } = await sb.from("auditorias_receta").update({ posiciones_alerta: { ...pa, tareas_diferidas: [...diferidas, nueva] } }).eq("id", recetaId);
    if (e2) throw e2;
  },
  // Cantidad de tareas PENDIENTE por equipo, para TODA la flota del cliente
  // de una sola pasada -- usado por el badge/filtro "Tareas Pendientes" de
  // la lista de equipos (mecanico.html), analogo a fetchEstadoAuditorias.
  async fetchTareasPendientesPorEquipo(clienteId) {
    const { data: eqs, error: eErr } = await sb.from("equipos").select("id_equipo").eq("cliente_id", clienteId).eq("activo", true);
    if (eErr) throw eErr;
    const equipoIds = (eqs || []).map(e => e.id_equipo);
    if (!equipoIds.length) return {};
    const { data: auds, error: eAud } = await sb.from("auditorias").select("id_auditoria,equipo_id").in("equipo_id", equipoIds);
    if (eAud) throw eAud;
    const audEquipoMap = {};
    (auds || []).forEach(a => { audEquipoMap[a.id_auditoria] = a.equipo_id; });
    const audIds = Object.keys(audEquipoMap);
    if (!audIds.length) return {};
    const { data: recetas, error: eRec } = await sb.from("auditorias_receta").select("auditoria_id,posiciones_alerta").in("auditoria_id", audIds);
    if (eRec) throw eRec;
    const resultado = {};
    (recetas || []).forEach(r => {
      const equipoId = audEquipoMap[r.auditoria_id];
      if (!equipoId) return;
      const diferidas = Array.isArray((r.posiciones_alerta || {}).tareas_diferidas) ? r.posiciones_alerta.tareas_diferidas : [];
      const count = diferidas.filter(t => t.estado === "PENDIENTE").length;
      if (count) resultado[equipoId] = (resultado[equipoId] || 0) + count;
    });
    return resultado;
  },
  // Todas las tareas PENDIENTE derivadas para este equipo, de cualquier
  // auditoria (no solo la ultima) -- para la pestaña "Tareas Pendientes e
  // Historial" del Admin y el arrastre automatico a la proxima auditoria/HC.
  async fetchTareasPendientesEquipo(equipoId) {
    const { data: auds, error: e1 } = await sb.from("auditorias").select("id_auditoria,fecha").eq("equipo_id", equipoId);
    if (e1) throw e1;
    const audIds = (auds || []).map(a => a.id_auditoria);
    if (!audIds.length) return [];
    const { data: recetas, error: e2 } = await sb.from("auditorias_receta").select("id,auditoria_id,posiciones_alerta").in("auditoria_id", audIds);
    if (e2) throw e2;
    const audMap = {}; (auds || []).forEach(a => { audMap[a.id_auditoria] = a; });
    const out = [];
    (recetas || []).forEach(r => {
      const diferidas = Array.isArray((r.posiciones_alerta || {}).tareas_diferidas) ? r.posiciones_alerta.tareas_diferidas : [];
      diferidas.filter(t => t.estado === "PENDIENTE").forEach(t => out.push({ ...t, receta_id: r.id, auditoria_id: r.auditoria_id, fecha_auditoria: audMap[r.auditoria_id] ? audMap[r.auditoria_id].fecha : null }));
    });
    return out.sort((a, b) => (b.fecha_origen || "").localeCompare(a.fecha_origen || ""));
  },
  // Requerimiento: consolidacion AUTOMATICA e INCONDICIONAL de todas las
  // tareas pendientes de un equipo al generar el instructivo de una
  // auditoria nueva -- sin preguntarle al mecanico si quiere sumarlas (antes
  // habia un modal "Si, sumar / No, solo las de hoy", se elimina). Unifica
  // dos fuentes que ya existian por separado:
  //   A) recetas de auditorias anteriores que quedaron con tareas sin
  //      terminar (fetchTareasPendientesAnteriores, checklist propio de esa
  //      auditoria con done:false).
  //   B) tareas puntuales derivadas a Pendiente por el Admin o el mecanico
  //      en cualquier momento (fetchTareasPendientesEquipo, tareas_diferidas
  //      con estado PENDIENTE de CUALQUIER auditoria pasada, no solo las
  //      ultimas 3).
  // Ambas fuentes se marcan como consumidas (sin_cambio / REASIGNADA) para
  // que no se sigan arrastrando duplicadas en la proxima auditoria -- si el
  // mecanico no las completa hoy, vuelven a caer en tareas_diferidas con
  // estado PENDIENTE via diferirTareaChecklist/finalizar (CambioForm), y por
  // lo tanto esta misma consolidacion las va a volver a traer la proxima vez
  // (punto 4 del requerimiento: "persistencia de gestion").
  async consolidarTareasPendientes(equipoId) {
    const [recetasIncompletas, tareasSueltas] = await Promise.all([
      db.fetchTareasPendientesAnteriores(equipoId).catch(() => []),
      db.fetchTareasPendientesEquipo(equipoId).catch(() => [])
    ]);
    const vistos = new Set();
    const consolidadas = [];
    recetasIncompletas.forEach(r => {
      const fecha = r.auditorias ? r.auditorias.fecha : null;
      tareasIncompletasDeReceta(r).forEach(texto => {
        const key = normStr(texto);
        if (!key || vistos.has(key)) return;
        vistos.add(key);
        consolidadas.push({ texto, origen: fecha, tipo_origen: "sistema" });
      });
    });
    tareasSueltas.forEach(t => {
      const key = normStr(t.texto);
      if (!key || vistos.has(key)) return;
      vistos.add(key);
      consolidadas.push({ texto: t.texto, origen: t.fecha_origen || t.fecha_auditoria || null, tipo_origen: t.tipo_origen || "mecanico", creado_por: t.creado_por || null });
    });
    if (recetasIncompletas.length) {
      await db.marcarRecetasSinCambio(recetasIncompletas.map(r => r.id)).catch(e => console.error("No se pudieron marcar las recetas incompletas como consolidadas", e));
    }
    if (tareasSueltas.length) {
      // Read-modify-write por receta de origen (agrupado, no una escritura
      // por tarea) para no pisarse si dos tareas pendientes vivian en la
      // misma fila -- mismo criterio que el resto de la app usa sobre
      // posiciones_alerta.
      const porReceta = {};
      tareasSueltas.forEach(t => { (porReceta[t.receta_id] = porReceta[t.receta_id] || []).push(t.id); });
      for (const recetaId of Object.keys(porReceta)) {
        const ids = porReceta[recetaId];
        try {
          const { data, error: eFresh } = await sb.from("auditorias_receta").select("posiciones_alerta").eq("id", recetaId).maybeSingle();
          if (eFresh) throw eFresh;
          const pa = (data && data.posiciones_alerta) || {};
          const diferidas = (Array.isArray(pa.tareas_diferidas) ? pa.tareas_diferidas : []).map(t => ids.includes(t.id) ? { ...t, estado: "REASIGNADA" } : t);
          const { error } = await sb.from("auditorias_receta").update({ posiciones_alerta: { ...pa, tareas_diferidas: diferidas } }).eq("id", recetaId);
          if (error) throw error;
        } catch (e) { console.error("No se pudo marcar una tarea pendiente como consolidada", e); }
      }
    }
    return consolidadas;
  },
  // "Reasignar a hoy" desde el panel de equipo del Admin: si el mecanico tiene
  // una hoja de cambio activa hoy para este equipo, la tarea se inyecta ahi
  // mismo (HACER_HOY, visible de inmediato); si no hay sesion activa, se deja
  // marcada para que el arrastre automatico de la proxima auditoria la traiga
  // sola (ver construirYGuardarAuditoria).
  // Agregar una tarea nueva a un equipo desde la ficha del equipo (Admin/SuperAdmin),
  // sin depender de la pestaña "Instructivos" (que solo lista auditorias de HOY).
  // Si el equipo tiene una HC en curso hoy, se inyecta directo como HACER_HOY
  // (visible al toque para el mecanico); si no, se guarda como PENDIENTE en la
  // ultima auditoria_receta del equipo para que quede en la tabla de pendientes
  // y el admin la pueda "Reasignar a hoy" cuando corresponda.
  async agregarTareaEquipo(equipoId, texto, adminUser) {
    const creadoPor = adminUser ? `${adminUser.nombre} ${adminUser.apellido || ""}`.trim() : "Admin";
    const receta = await db.fetchRecetaEnProcesoHoy(equipoId);
    if (receta) {
      const pa = receta.posiciones_alerta || {};
      const extras = Array.isArray(pa.tareas_extra) ? pa.tareas_extra : [];
      const nuevaTarea = { id: uuid(), texto, done: false, tipo_origen: "admin", creado_por: creadoPor, fecha_origen: todayISO(), estado: "HACER_HOY" };
      const { error } = await sb.from("auditorias_receta").update({ posiciones_alerta: { ...pa, tareas_extra: [...extras, nuevaTarea] } }).eq("id", receta.id);
      if (error) throw error;
      return { inyectada: true };
    }
    const { data: auds, error: eAud } = await sb.from("auditorias").select("id_auditoria,fecha").eq("equipo_id", equipoId).order("fecha", { ascending: false }).limit(1);
    if (eAud) throw eAud;
    if (!auds || !auds.length) throw new Error("Este equipo todavia no tiene ninguna auditoria registrada.");
    const { data: recetaUltima, error: eRec } = await sb.from("auditorias_receta").select("id,posiciones_alerta").eq("auditoria_id", auds[0].id_auditoria).order("creado_en", { ascending: false }).limit(1).maybeSingle();
    if (eRec) throw eRec;
    if (!recetaUltima) throw new Error("Este equipo todavia no tiene ningun instructivo registrado.");
    const pa = recetaUltima.posiciones_alerta || {};
    const diferidas = Array.isArray(pa.tareas_diferidas) ? pa.tareas_diferidas : [];
    const nuevaDiferida = { id: uuid(), texto, tipo_origen: "admin", creado_por: creadoPor, fecha_origen: todayISO(), estado: "PENDIENTE" };
    const { error } = await sb.from("auditorias_receta").update({ posiciones_alerta: { ...pa, tareas_diferidas: [...diferidas, nuevaDiferida] } }).eq("id", recetaUltima.id);
    if (error) throw error;
    return { inyectada: false };
  },
  // Actividad en Faena (En Vivo): registra un evento de sesion de trabajo.
  // No se pisa el anterior -- se inserta una fila nueva por evento, asi el
  // Admin puede ver el estado actual (la mas reciente por equipo, ver
  // fetchActividadFaena) sin perder el historial de la jornada.
  async registrarEventoSesion(clienteId, equipoId, usuarioId, evento, extra) {
    if (!equipoId || !usuarioId) return;
    const row = { cliente_id: clienteId, equipo_id: equipoId, usuario_id: usuarioId, evento, auditoria_id: (extra && extra.auditoriaId) || null, cambio_id: (extra && extra.cambioId) || null };
    const { error } = await sb.from("sesiones_trabajo").insert(row);
    if (error) { console.error("No se pudo registrar el evento de sesion", evento, error); return; }
    // Requerimiento 1.2: alerta de hito operativo para el Admin en cada
    // transicion de estado (severidad info -- no requiere accion, solo
    // visibilidad; ver NIVELES_ALERTA.info y ActividadFaenaRow).
    const HITO_TEXTO = {
      AUDITORIA_INICIADA: ["Auditoría Iniciada", "inició la auditoría"],
      AUDITORIA_FINALIZADA: ["Auditoría Finalizada", "finalizó la auditoría"],
      // Requerimiento 1.2: al pasar a Recomendaciones (cierre de auditoria) el
      // texto de la alerta es fijo (no usa la plantilla generica de abajo)
      // porque el pedido especifica la redaccion exacta.
      EN_RECOMENDACIONES: ["Recomendaciones Listas", null],
      HOJA_CAMBIO_EN_PROCESO: ["Hoja de Cambio Iniciada", "inició la Hoja de Cambio"],
      HOJA_CAMBIO_FINALIZADA: ["Hoja de Cambio Finalizada", "finalizó la Hoja de Cambio"]
    };
    const hito = HITO_TEXTO[evento];
    if (hito) {
      const equipoLabel = (extra && extra.equipoLabel) || equipoId;
      const mecanicoNombre = (extra && extra.mecanicoNombre) || "El mecánico";
      const descripcion = evento === "EN_RECOMENDACIONES"
        ? `Auditoría finalizada. Recomendaciones listas para revisión. Equipo ${equipoLabel}.`
        : `${mecanicoNombre} ${hito[1]} en el equipo ${equipoLabel}.`;
      const { error: eAlerta } = await sb.from("alertas").insert({
        id: uuid(), cliente_id: clienteId, equipo_id: equipoId, mecanico_id: usuarioId,
        tipo: "hito_operativo", severidad: "info", estado: "nueva",
        titulo: hito[0], descripcion,
        leida_mecanico: true, leida_admin: false, leida_superadmin: false
      });
      if (eAlerta) console.error("No se pudo generar la alerta de hito operativo", eAlerta);
    }
  },
  // Requerimiento 2/3: mueve una tarea ACTIVA (recomendacion del sistema o
  // tarea_extra) del instructivo en curso a Pendiente. A diferencia de
  // reasignarTareaAHoy (que opera sobre tareas_diferidas), esta lee/escribe
  // recomendaciones o tareas_extra segun `esExtra`, en un unico update para
  // evitar el race de dos escrituras sobre la misma fila.
  async enviarTareaActivaAPendiente(recetaId, tarea, esExtra, adminUser) {
    const { data, error: eFresh } = await sb.from("auditorias_receta").select("posiciones_alerta").eq("id", recetaId).maybeSingle();
    if (eFresh) throw eFresh;
    const pa = (data && data.posiciones_alerta) || {};
    const creadoPor = adminUser ? `${adminUser.nombre} ${adminUser.apellido || ""}`.trim() : "Admin";
    const diferidas = Array.isArray(pa.tareas_diferidas) ? pa.tareas_diferidas : [];
    const nuevaDiferida = {
      id: tarea.id || uuid(), texto: tarea.texto, tipo_origen: tarea.tipo_origen || (esExtra ? "mecanico" : "sistema"),
      creado_por: creadoPor, fecha_origen: tarea.fecha_origen || todayISO(), estado: "PENDIENTE"
    };
    // Ojo: a diferencia de las recomendaciones (siempre tienen id, ver
    // generarRecomendaciones), las tareas_extra que persiste
    // persistChecklist en mecanico.html NO llevan id. Filtrar por id en ese
    // caso borraria de un saque todos los items sin id. Se ubica el indice
    // exacto por id si existe, o por contenido (texto+fecha_origen+creado_por)
    // si no, y se sacan solo esa posicion.
    function sacarUnaCoincidencia(lista) {
      let idx = -1;
      if (tarea.id) idx = lista.findIndex(t => t.id === tarea.id);
      if (idx === -1) idx = lista.findIndex(t => !t.id && t.texto === tarea.texto && t.fecha_origen === tarea.fecha_origen && t.creado_por === tarea.creado_por);
      if (idx === -1) return lista;
      return [...lista.slice(0, idx), ...lista.slice(idx + 1)];
    }
    const nuevaPa = esExtra
      ? { ...pa, tareas_extra: sacarUnaCoincidencia(Array.isArray(pa.tareas_extra) ? pa.tareas_extra : []), tareas_diferidas: [...diferidas, nuevaDiferida] }
      : { ...pa, recomendaciones: sacarUnaCoincidencia(Array.isArray(pa.recomendaciones) ? pa.recomendaciones : []), tareas_diferidas: [...diferidas, nuevaDiferida] };
    const { error } = await sb.from("auditorias_receta").update({ posiciones_alerta: nuevaPa }).eq("id", recetaId);
    if (error) throw error;
  },
  async reasignarTareaAHoy(equipoId, tarea, adminUser) {
    const receta = await db.fetchRecetaEnProcesoHoy(equipoId);
    const { data: origenRow, error: eOrigen } = await sb.from("auditorias_receta").select("posiciones_alerta").eq("id", tarea.receta_id).maybeSingle();
    if (eOrigen) throw eOrigen;
    const paOrigen = origenRow.posiciones_alerta || {};
    const diferidas = (Array.isArray(paOrigen.tareas_diferidas) ? paOrigen.tareas_diferidas : []).map(t =>
      t.id === tarea.id ? { ...t, estado: receta ? "REASIGNADA" : "HACER_HOY", reasignado_por: adminUser ? adminUser.nombre : null, reasignado_en: todayISO() } : t
    );
    const nuevaTarea = { id: uuid(), texto: tarea.texto, done: false, tipo_origen: tarea.tipo_origen || "admin", creado_por: tarea.creado_por || (adminUser ? adminUser.nombre : "Admin"), fecha_origen: tarea.fecha_origen, estado: "HACER_HOY" };
    // Si la tarea pendiente vivia en la MISMA receta que esta hoy en_proceso,
    // los dos cambios (marcar la diferida como reasignada + agregarla a
    // tareas_extra) tienen que ir en UN solo update -- si se hacen en dos
    // updates separados sobre la misma fila, el segundo pisa al primero
    // porque cada uno parte de su propia lectura vieja de posiciones_alerta.
    if (receta && receta.id === tarea.receta_id) {
      const extras = Array.isArray(paOrigen.tareas_extra) ? paOrigen.tareas_extra : [];
      await sb.from("auditorias_receta").update({ posiciones_alerta: { ...paOrigen, tareas_diferidas: diferidas, tareas_extra: [...extras, nuevaTarea] } }).eq("id", tarea.receta_id);
      return { inyectada: true };
    }
    await sb.from("auditorias_receta").update({ posiciones_alerta: { ...paOrigen, tareas_diferidas: diferidas } }).eq("id", tarea.receta_id);
    if (receta) {
      const pa = receta.posiciones_alerta || {};
      const extras = Array.isArray(pa.tareas_extra) ? pa.tareas_extra : [];
      await sb.from("auditorias_receta").update({ posiciones_alerta: { ...pa, tareas_extra: [...extras, nuevaTarea] } }).eq("id", receta.id);
      return { inyectada: true };
    }
    return { inyectada: false };
  }
};

/* =====================================================================
   6 ESTADOS ESTRICTOS DE AUDITORIA (badges/filtros de la lista de equipos,
   mecanico.html y admin.html)
   1. Aud. Abierta       -- ultima auditoria con 48hs o menos desde su creacion.
   2. Aud. NO Trabajada  -- paso la ventana de 48hs sin haber pasado NI
                             cerrado su Hoja de Cambio (lecturas incompletas,
                             o receta en_proceso/pendiente/sin_cambio/inexistente).
   3. Al día             -- auditoria CERRADA (lecturas completas + HC
                             completada/parcial), dentro del periodo de
                             vencimiento configurado, SIN tareas pendientes.
   4. Tareas Pendientes  -- igual que "Al día" pero CON tareas pendientes
                             derivadas a la historia clinica del equipo.
   5. Aud. Vencida       -- auditoria CERRADA pero fuera del periodo de
                             vencimiento configurado (meses_vencimiento_auditoria).
   6. Sin Auditoria      -- el equipo nunca tuvo ninguna auditoria.
===================================================================== */
function dentroDePeriodoAuditoria(fechaISO, meses) {
  if (!fechaISO) return false;
  const limite = new Date();
  limite.setMonth(limite.getMonth() - (parseFloat(meses) || 0));
  return new Date(fechaISO + "T00:00:00") >= limite;
}
// `info` = { fecha, estadoAuditoria, abierta, recetaCerrada } (ver
// fetchEstadoAuditorias/fetchEstadoAuditoriaEquipo).
// Bug reportado: "abierta" (dentro de 48hs) tenia prioridad absoluta sobre
// todo lo demas -- un equipo con la HC YA cerrada (Finalizar hoja de cambio)
// seguia mostrando el badge azul "Aud. Abierta" durante toda la ventana de
// 48hs, en vez de pasar de inmediato a Al dia/Tareas Pendientes. "Abierta"
// ahora significa lo que dice: todavia esta ABIERTA, o sea sin cerrar (HC
// sin pasar/cerrar) Y dentro de las 48hs. Apenas se cierra la HC
// (recetaCerrada=true), el estado pasa directo al que corresponda sin
// esperar a que venzan las 48hs.
function equipoAuditEstado(info, mesesVencimiento, tienePendientes) {
  if (!info) return "sin_auditoria";                                         // 6
  // La HC ya se cerro (Finalizar hoja de cambio) -- el estado se resuelve
  // por el periodo de vencimiento, sin importar si siguen dentro de las
  // 48hs desde la creacion de la auditoria o no.
  if (info.recetaCerrada) {
    if (dentroDePeriodoAuditoria(info.fecha, mesesVencimiento)) {
      return tienePendientes ? "pendientes" : "al_dia";                      // 4 / 3
    }
    return "vencida";                                                       // 5
  }
  // HC todavia sin cerrar: "abierta" mientras dure la ventana de 48hs desde
  // creado_en, "no_trabajada" recien pasada esa ventana.
  return info.abierta ? "abierta" : "no_trabajada";                          // 1 / 2
}
function equipoAuditColor(estado) {
  if (estado === "al_dia") return "green";
  if (estado === "pendientes") return "amber";
  if (estado === "abierta") return "blue";
  if (estado === "no_trabajada") return "orange";
  if (estado === "vencida") return "red";
  return "gray";
}
function equipoAuditIcono(estado) {
  if (estado === "al_dia") return "🟢";
  if (estado === "pendientes") return "🟡";
  if (estado === "abierta") return "🔵";
  if (estado === "no_trabajada") return "🟠";
  if (estado === "vencida") return "🔴";
  return "⚪";
}
function equipoAuditLabel(estado) {
  if (estado === "al_dia") return "Al día";
  if (estado === "pendientes") return "Tareas Pendientes";
  if (estado === "abierta") return "Aud. Abierta";
  if (estado === "no_trabajada") return "Aud. NO Trabajada";
  if (estado === "vencida") return "Aud. Vencida";
  return "Sin Auditoría";
}
// Tareas incompletas de un instructivo (auditorias_receta), leidas desde su
// posiciones_alerta.recomendaciones/tareas_extra (tareas_pendientes es solo un contador).
function tareasIncompletasDeReceta(receta) {
  const pa = (receta && receta.posiciones_alerta) || {};
  const recs = (pa.recomendaciones || []).filter(r => !r.done).map(r => r.texto);
  const extra = (pa.tareas_extra || []).filter(t => !t.done).map(t => t.texto);
  return [...recs, ...extra];
}

/* =====================================================================
   ESTADO DE NEUMATICO (alertas en tiempo real)
===================================================================== */
function evaluarPosicion(axleCfg, cfg, pos, tipoEquipo, data) {
  const tipo = posType(axleCfg, pos); // D | M | auxilio
  const mm = [data.mm_borde_izq, data.mm_centro, data.mm_borde_der].map(v => parseFloat(v)).filter(v => !isNaN(v));
  const minMM = mm.length ? Math.min(...mm) : null;
  const esSemi = tipoEquipo === "SEMI";
  const mmMin = tipo === "auxilio" ? cfg.mm_minimo_auxilio : (esSemi ? cfg.mm_minimo_semi : cfg.mm_minimo_tracto);
  const mmAmarillo = esSemi ? cfg.mm_amarillo_semi : cfg.mm_amarillo_tracto;
  const psiObjetivo = axleCfg.psiFijo || (tipo === "D" ? cfg.psi_delantero : tipo === "auxilio" ? (esSemi ? cfg.psi_auxilio_semi : cfg.psi_auxilio_tracto) : cfg.psi_traccion);
  const tol = psiObjetivo * (cfg.psi_tolerancia_pct / 100);
  const psi = parseFloat(data.psi);
  // Requerimiento: "Tiene Autoinflado" por eje -- ese eje no tiene PSI
  // manual, asi que no participa de ninguna validacion/alerta de presion.
  const autoinflado = tieneAutoinflado(axleCfg, pos);

  let status = "ok";
  let motivos = [];
  if (minMM != null) {
    if (minMM < mmMin) { status = "alerta"; motivos.push(`mm ${minMM} bajo mínimo ${mmMin}`); }
    else if (minMM < mmAmarillo && status !== "alerta") { status = "atencion"; motivos.push(`mm ${minMM} cerca del mínimo`); }
  }
  if (!autoinflado && !isNaN(psi)) {
    if (Math.abs(psi - psiObjetivo) > tol * 2) { status = "alerta"; motivos.push(`psi ${psi} muy fuera de rango`); }
    else if (Math.abs(psi - psiObjetivo) > tol && status !== "alerta") { status = "atencion"; motivos.push(`psi ${psi} fuera de tolerancia`); }
  }
  return { status, motivos, minMM, psiObjetivo, mmMin, mmAmarillo, autoinflado };
}

/* =====================================================================
   MOTOR DE SINCRONIZACION OFFLINE
===================================================================== */
let syncing = false;
const MAX_INTENTOS_SYNC = 3;
async function syncQueue(onProgress) {
  if (syncing || !navigator.onLine) return;
  // Los items que ya agotaron sus reintentos quedan en la cola (para que no
  // se pierda el dato y el admin los pueda revisar) pero no se vuelven a
  // intentar en cada pasada automatica.
  const queue = getQueue().filter(q => (q.intentos || 0) < MAX_INTENTOS_SYNC).sort((a, b) => a.ts - b.ts);
  if (!queue.length) return; // nada para hacer: no emitir eventos de sync "de la nada"
  syncing = true;
  let synced = 0, failed = 0;
  window.dispatchEvent(new CustomEvent("mosa-sync-start"));
  try {
    for (const item of queue) {
      try {
        await enviarItem(item);
        removeFromQueue(item.id);
        synced++;
        if (onProgress) onProgress(item);
      } catch (e) {
        // 23505 = unique_violation: el insert anterior en realidad SI llego al
        // servidor (la respuesta se perdio por una conexion inestable, tipica
        // en 3G/4G de campo), y el reintento choca con su propio id. Tratamos
        // esto como exito para no dejar el item trabado para siempre.
        if (e && e.code === "23505") { removeFromQueue(item.id); synced++; continue; }
        console.error("Error sincronizando", item, e);
        // No usar "break": un item que sigue fallando (ej. sin conexion real)
        // no debe bloquear la sincronizacion del resto de la cola.
        const q = getQueue();
        const idx = q.findIndex(x => x.id === item.id);
        if (idx !== -1) {
          q[idx].intentos = (q[idx].intentos || 0) + 1;
          q[idx].error = (e && e.message) || String(e);
          setQueue(q);
        }
        failed++;
      }
    }
  } finally {
    syncing = false;
    window.dispatchEvent(new CustomEvent("mosa-sync-done", { detail: { synced, failed } }));
  }
}
async function enviarItem(item) {
  switch (item.tipo) {
    case "novedad": return enviarNovedad(item.data);
    case "auditoria": return enviarAuditoria(item.data);
    case "cambio": return enviarCambio(item.data);
    case "cambio_header": return enviarCambioHeader(item.data);
    case "cambio_item": return enviarCambioItem(item.data);
    case "cambio_checklist": return enviarCambioChecklist(item.data);
    case "cambio_cierre": return enviarCambioCierre(item.data);
    case "alerta": return enviarAlerta(item.data);
    case "discrepancia_auditoria": return enviarDiscrepanciaAuditoria(item.data);
    case "discrepancia": return enviarDiscrepancia(item.data);
    case "update_equipo_km": return enviarUpdateEquipoKm(item.data);
    default: throw new Error("tipo desconocido " + item.tipo);
  }
}
async function enviarDiscrepancia(data) {
  if (data.rows && data.rows.length) {
    const { error } = await sb.from("discrepancias_inventario").insert(data.rows);
    if (error) throw error;
  }
  if (data.alerta) {
    const { error: e2 } = await sb.from("alertas").insert(data.alerta);
    if (e2) throw e2;
  }
  if (data.alertas && data.alertas.length) {
    const { error: e3 } = await sb.from("alertas").insert(data.alertas);
    if (e3) throw e3;
  }
}
async function enviarUpdateEquipoKm(data) {
  const { error } = await sb.from("equipos").update({ kilometros: data.kilometros }).eq("id_equipo", data.equipo_id);
  if (error) throw error;
}
async function enviarDiscrepanciaAuditoria(data) {
  const { error } = await sb.from("discrepancias_inventario").insert(data);
  if (error) throw error;
}
async function enviarAlerta(data) {
  const { error } = await sb.from("alertas").insert(data);
  if (error) throw error;
}
async function enviarNovedad(data) {
  const { checklist, ...cab } = data;
  const { error: e1 } = await sb.from("check_diario").insert(cab);
  if (e1) throw e1;
  const rows = checklist.map(c => ({ id: uuid(), novedad_id: cab.id, herramienta: c.herramienta, cantidad: c.cantidad }));
  if (rows.length) { const { error: e2 } = await sb.from("check_diario_herramientas").insert(rows); if (e2) throw e2; }
}
// Bug 1: si el numero de fuego no existia en el sistema, la fila se crea ya
// montada (no "de bodega" -- si esta funcion corre es porque se la vinculo a
// un equipo/posicion, sea desde la auditoria o desde el montaje de la HC),
// asi que estado_actual/bodega tienen que reflejar eso, y el tipo (direccional/
// traccional/eje_libre) viene inferido de la posicion + config de ejes por
// quien llama (construirYGuardarAuditoria, montarNeumatico), no se adivina aca.
async function asegurarNeumatico(clienteId, numeroFuego, equipoId, posicion, extra) {
  const { data: existente } = await sb.from("neumaticos").select("id_neumatico").eq("cliente_id", clienteId).eq("numero_fuego", numeroFuego).maybeSingle();
  if (existente) return;
  await sb.from("neumaticos").insert({
    id_neumatico: uuid(), numero_fuego: numeroFuego, cliente_id: clienteId,
    marca: (extra && extra.marca) || null, modelo: (extra && extra.modelo) || null, medida: (extra && extra.medida) || null,
    tipo: (extra && extra.tipo) || null,
    // Linea base (primera auditoria u otro alta inicial): mm/PSI ingresados
    // quedan en el inventario maestro, no solo en auditoria_posiciones.
    psi_actual: (extra && extra.psi != null) ? extra.psi : null,
    milimetros: (extra && extra.milimetros != null) ? extra.milimetros : null,
    // equipoId puede venir null aca (alta de un neumatico de salida en
    // enviarCambio, ver mas abajo) -- en ese caso lo deja sin bodega
    // temporalmente, actualizarNeumaticoSale la fija al destino real acto
    // seguido. Si viene con equipo real, queda en la bodega "en_equipo".
    estado_actual: "en_uso", bodega: equipoId ? BODEGA_ESTADOS.EN_EQUIPO : null, equipo_actual: equipoId, posicion_actual: posicion,
    fecha_ingreso: todayISO(), activo: true
  });
}
// Bug critico de sincronizacion: enviarAuditoria hace 3 inserts seguidos
// (auditorias -> auditoria_posiciones -> auditorias_receta). Si el 2do o 3ro
// fallaba (por una caida de red a mitad de camino, tipico en 3G/4G de campo),
// el item quedaba en la cola y el reintento volvia a ejecutar la funcion
// entera desde el paso 1 -- que ahora choca con su propio id_auditoria
// (23505, unique_violation), y syncQueue trata cualquier 23505 como "ya se
// habia sincronizado antes" y descarta el item COMPLETO sin haber llegado a
// insertar auditoria_posiciones/auditorias_receta. El mecanico ve "Auditoria
// guardada" (los eventos de sesiones_trabajo se insertan aparte y si
// funcionan), pero la receta jamas existe -> Recomendaciones/Hoja de Cambio
// en Vivo del Admin y el propio checklist del mecanico quedan vacios para
// siempre, sin ningun error visible. Fix: los 3 inserts se hacen con
// upsert(onConflict:'<pk>') en vez de insert() puro, para que un reintento
// parcial reconcilie en lugar de perder los pasos que faltaban.
async function enviarAuditoria(data) {
  const { posiciones, receta, cliente_id, ...rest } = data;
  const cab = { ...rest, cliente_id };
  const { error: e1 } = await sb.from("auditorias").upsert(cab, { onConflict: "id_auditoria" });
  if (e1) throw e1;
  for (const p of posiciones) {
    if (p.numero_fuego) await asegurarNeumatico(cliente_id, p.numero_fuego, cab.equipo_id, p.posicion, p);
  }
  // Requerimiento: al mecanico NUNCA se lo traba en el dia a dia por una
  // discrepancia -- se trabaja siempre segun la ULTIMA auditoria. Antes,
  // si el fuego auditado en una posicion no coincidia con lo que el
  // sistema ya tenia ahi (numero de fuego de otro equipo, por ejemplo), la
  // posicion NO se reasignaba hasta que el Admin aprobara la discrepancia
  // (ver el viejo comentario de "Item 9" mas abajo en el historial) -- el
  // mecanico quedaba con el mapa mostrando el neumatico viejo, sin poder
  // seguir operando ese equipo con los datos reales. Ahora la auditoria
  // reasigna equipo_actual/posicion_actual/bodega de inmediato (con o sin
  // discrepancia), y la discrepancia igual queda registrada aparte
  // (discrepancias_inventario) para que el Admin la revise por la alerta a
  // su perfil, ya con el equipo operando normalmente.
  for (const p of posiciones) {
    if (!p.numero_fuego) continue;
    // Libera cualquier OTRO neumatico que haya quedado apuntando a esta
    // misma posicion de este equipo con un fuego distinto -- evita que dos
    // filas reclamen la misma posicion_actual tras un cambio de fuego
    // detectado en la auditoria.
    await sb.from("neumaticos").update({ posicion_actual: null })
      .eq("cliente_id", cliente_id).eq("equipo_actual", cab.equipo_id).eq("posicion_actual", p.posicion)
      .neq("numero_fuego", p.numero_fuego);
    const upd = {
      equipo_actual: cab.equipo_id, posicion_actual: p.posicion,
      bodega: BODEGA_ESTADOS.EN_EQUIPO, estado_actual: "en_uso"
    };
    if (p.psi != null) upd.psi_actual = p.psi;
    if (p.milimetros != null) upd.milimetros = p.milimetros;
    if (p.marca) upd.marca = p.marca;
    if (p.modelo) upd.modelo = p.modelo;
    // Requerimiento: Checkpoint verificado en la Auditoria -- se persiste en
    // neumaticos.checkpoint igual que ya hacia actualizarExtras (HC), asi el
    // icono del mapa y el motor de reglas ven el mismo dato sea cual sea la
    // pantalla donde se confirmo.
    if (p.checkpoint != null) upd.checkpoint = p.checkpoint;
    await sb.from("neumaticos").update(upd).eq("cliente_id", cliente_id).eq("numero_fuego", p.numero_fuego);
  }
  const rows = posiciones.map(p => ({
    id: p.id, posicion: p.posicion, numero_fuego: p.numero_fuego || null,
    milimetros: p.milimetros, psi: p.psi, mm_borde_izq: p.mm_borde_izq, mm_centro: p.mm_centro, mm_borde_der: p.mm_borde_der,
    tipo_desgaste: p.tipo_desgaste || null, marca: p.marca || null, modelo: p.modelo || null,
    url_foto_desgaste_irregular: p.url_foto_desgaste_irregular || null, checkpoint: p.checkpoint,
    auditoria_id: cab.id_auditoria
  }));
  if (rows.length) { const { error: e2 } = await sb.from("auditoria_posiciones").upsert(rows, { onConflict: "id" }); if (e2) throw e2; }
  if (receta) { const { error: e3 } = await sb.from("auditorias_receta").upsert({ ...receta, auditoria_id: cab.id_auditoria, cliente_id }, { onConflict: "id" }); if (e3) throw e3; }
  await sb.from("equipos").update({ kilometros: cab.kilometraje }).eq("id_equipo", cab.equipo_id);
}
async function insertMovimientoBodega(clienteId, mecanicoId, tipo, origen, numeroFuego) {
  const { error } = await sb.from("movimientos_bodega").insert({
    id: uuid(), cliente_id: clienteId, mecanico_id: mecanicoId, fecha: todayISO(),
    categoria: "neumatico", tipo, origen, numero_fuego: numeroFuego
  });
  if (error) console.error("No se pudo registrar movimiento de bodega", error);
}
async function enviarCambio(data) {
  const { sale, entra, rotaciones, intervenciones, alertas, recetaUpdate, cliente_id, ...cab } = data;
  const mecanicoId = cab.bultero_id;
  const { error: e1 } = await sb.from("cambios_neumaticos").insert(cab);
  if (e1) throw e1;
  const detalle = [];
  // SALIDAS: cambio_detalle (tipo='sale', motivo_salida), neumaticos (bodega/estado),
  // movimientos_bodega (tipo='salida', origen segun motivo).
  for (const s of sale) {
    await asegurarNeumatico(cliente_id, s.numero_fuego, null, null, s);
    detalle.push({ id: uuid(), cambio_id: cab.id_cambio, tipo: "sale", numero_fuego: s.numero_fuego, posicion: s.posicion || null, milimetros: s.milimetros || null, psi: s.psi || null, estado: null, motivo_salida: s.motivo_salida || s.motivo || null });
    await actualizarNeumaticoSale(cliente_id, s);
    await insertMovimientoBodega(cliente_id, mecanicoId, "salida", s.origen_mov || s.motivo || "salida", s.numero_fuego);
  }
  // ENTRADAS (montaje): cambio_detalle (tipo='entra', estado=tipo original),
  // neumaticos (equipo/posicion, estado_actual='en_uso'), movimientos_bodega
  // (tipo='entrada', origen='montaje').
  for (const en of entra) {
    await asegurarNeumatico(cliente_id, en.numero_fuego, cab.equipo_id, en.posicion, en);
    detalle.push({ id: uuid(), cambio_id: cab.id_cambio, tipo: "entra", numero_fuego: en.numero_fuego, posicion: en.posicion || null, milimetros: en.milimetros || null, psi: en.psi || null, estado: en.estado || null, motivo_salida: null });
    await actualizarNeumaticoEntra(cliente_id, cab.equipo_id, en);
    await insertMovimientoBodega(cliente_id, mecanicoId, "entrada", "montaje", en.numero_fuego);
  }
  // ROTACIONES: 4 filas de cambio_detalle (sale A / entra A / sale B / entra B),
  // se intercambia posicion_actual entre A y B. El inventario NO cambia y no se
  // registran movimientos_bodega.
  for (const r of (rotaciones || [])) {
    const a = r.a, b = r.b;
    detalle.push({ id: uuid(), cambio_id: cab.id_cambio, tipo: "sale", numero_fuego: a.numero_fuego, posicion: r.origen, milimetros: a.mm || null, psi: a.psi || null, estado: null, motivo_salida: "rotacion" });
    detalle.push({ id: uuid(), cambio_id: cab.id_cambio, tipo: "entra", numero_fuego: a.numero_fuego, posicion: r.destino, milimetros: a.mm || null, psi: a.psi || null, estado: null, motivo_salida: "rotacion" });
    if (b) {
      detalle.push({ id: uuid(), cambio_id: cab.id_cambio, tipo: "sale", numero_fuego: b.numero_fuego, posicion: r.destino, milimetros: b.mm || null, psi: b.psi || null, estado: null, motivo_salida: "rotacion" });
      detalle.push({ id: uuid(), cambio_id: cab.id_cambio, tipo: "entra", numero_fuego: b.numero_fuego, posicion: r.origen, milimetros: b.mm || null, psi: b.psi || null, estado: null, motivo_salida: "rotacion" });
      // Swap seguro (evita choque si hay indice unico por equipo/posicion):
      // A -> null, B -> origen, A -> destino.
      await sb.from("neumaticos").update({ posicion_actual: null }).eq("cliente_id", cliente_id).eq("numero_fuego", a.numero_fuego).eq("equipo_actual", cab.equipo_id);
      await sb.from("neumaticos").update({ posicion_actual: r.origen }).eq("cliente_id", cliente_id).eq("numero_fuego", b.numero_fuego).eq("equipo_actual", cab.equipo_id);
      await sb.from("neumaticos").update({ posicion_actual: r.destino }).eq("cliente_id", cliente_id).eq("numero_fuego", a.numero_fuego).eq("equipo_actual", cab.equipo_id);
    } else {
      await sb.from("neumaticos").update({ posicion_actual: r.destino }).eq("cliente_id", cliente_id).eq("numero_fuego", a.numero_fuego).eq("equipo_actual", cab.equipo_id);
    }
  }
  if (detalle.length) { const { error: e2 } = await sb.from("cambio_detalle").insert(detalle); if (e2) throw e2; }
  if (intervenciones && intervenciones.length) {
    const { error: e3 } = await sb.from("intervenciones").insert(intervenciones); if (e3) throw e3;
    // Regulacion de PSI: actualizar neumaticos.psi_actual (no se toca auditoria_posiciones).
    for (const iv of intervenciones) {
      if (iv.tipo === "regulacion_psi" && iv.psi_nuevo != null && iv.numero_fuego) {
        await sb.from("neumaticos").update({ psi_actual: iv.psi_nuevo }).eq("cliente_id", cliente_id).eq("numero_fuego", iv.numero_fuego);
      }
    }
  }
  await sb.from("equipos").update({ kilometros: cab.kilometraje }).eq("id_equipo", cab.equipo_id);
  // Cierre del instructivo asociado: parcial (quedan tareas) o completado.
  if (recetaUpdate && recetaUpdate.id) {
    const { error: e4 } = await sb.from("auditorias_receta").update({
      estado: recetaUpdate.estado, tareas_cumplidas: recetaUpdate.tareas_cumplidas, tareas_pendientes: recetaUpdate.tareas_pendientes
    }).eq("id", recetaUpdate.id);
    if (e4) console.error("No se pudo actualizar el estado del instructivo", e4);
  }
  for (const a of (alertas || [])) await insertAlerta(a);
}
/* =====================================================================
   HOJA DE CAMBIO — persistencia incremental (Bug 1)
   Cada movimiento se guarda apenas se confirma (no se espera a "Finalizar").
   El header (cambios_neumaticos) se crea una sola vez, en el primer
   movimiento de la sesion; los siguientes movimientos referencian ese
   mismo id_cambio. Al recargar la pagina, mecanico.html reconstruye el
   mapa leyendo `neumaticos` (ya actualizado por estos inserts) y el
   checklist desde `auditorias_receta.posiciones_alerta` (actualizado en
   cada toggle via enviarCambioChecklist).
===================================================================== */
async function enviarCambioHeader(data) {
  // cambios_neumaticos no tiene columna cliente_id (ver nota en enviarCambio):
  // se usa solo para lo que necesita el emisor de la cola, no va en el insert.
  const { cliente_id, ...cab } = data;
  const { error } = await sb.from("cambios_neumaticos").insert(cab);
  if (error) throw error;
}
async function enviarCambioItem(data) {
  const { kind, cliente_id, mecanico_id, equipo_id, cambio_id, item } = data;
  if (kind === "sale") {
    await asegurarNeumatico(cliente_id, item.numero_fuego, null, null, item);
    // Requerimiento: evidencia fotografica del retiro por Daño/Otro (ver
    // RetiroModal en mecanico.html) queda vinculada al registro del
    // desmonte, no solo en la alerta de baja_prematura.
    const { error } = await sb.from("cambio_detalle").insert({ id: uuid(), cambio_id, tipo: "sale", numero_fuego: item.numero_fuego, posicion: item.posicion || null, milimetros: item.milimetros || null, psi: item.psi || null, estado: null, motivo_salida: item.motivo_salida || item.motivo || null, foto_url: item.foto_url || null });
    if (error) throw error;
    await actualizarNeumaticoSale(cliente_id, item);
    await insertMovimientoBodega(cliente_id, mecanico_id, "salida", item.origen_mov || item.motivo || "salida", item.numero_fuego);
  } else if (kind === "entra") {
    if (item.id_neumatico_origen) await renombrarNeumaticoOrigen(item.id_neumatico_origen, equipo_id, item);
    else { await asegurarNeumatico(cliente_id, item.numero_fuego, equipo_id, item.posicion, item); await actualizarNeumaticoEntra(cliente_id, equipo_id, item); }
    const { error } = await sb.from("cambio_detalle").insert({ id: uuid(), cambio_id, tipo: "entra", numero_fuego: item.numero_fuego, posicion: item.posicion || null, milimetros: item.milimetros || null, psi: item.psi || null, estado: item.estado || null, motivo_salida: null });
    if (error) throw error;
    await insertMovimientoBodega(cliente_id, mecanico_id, "entrada", "montaje", item.numero_fuego);
  } else if (kind === "rotacion") {
    const r = item, a = r.a, b = r.b;
    const detalle = [
      { id: uuid(), cambio_id, tipo: "sale", numero_fuego: a.numero_fuego, posicion: r.origen, milimetros: a.mm || null, psi: a.psi || null, estado: null, motivo_salida: "rotacion" },
      { id: uuid(), cambio_id, tipo: "entra", numero_fuego: a.numero_fuego, posicion: r.destino, milimetros: a.mm || null, psi: a.psi || null, estado: null, motivo_salida: "rotacion" }
    ];
    if (b) {
      detalle.push({ id: uuid(), cambio_id, tipo: "sale", numero_fuego: b.numero_fuego, posicion: r.destino, milimetros: b.mm || null, psi: b.psi || null, estado: null, motivo_salida: "rotacion" });
      detalle.push({ id: uuid(), cambio_id, tipo: "entra", numero_fuego: b.numero_fuego, posicion: r.origen, milimetros: b.mm || null, psi: b.psi || null, estado: null, motivo_salida: "rotacion" });
      await sb.from("neumaticos").update({ posicion_actual: null }).eq("cliente_id", cliente_id).eq("numero_fuego", a.numero_fuego).eq("equipo_actual", equipo_id);
      await sb.from("neumaticos").update({ posicion_actual: r.origen }).eq("cliente_id", cliente_id).eq("numero_fuego", b.numero_fuego).eq("equipo_actual", equipo_id);
      await sb.from("neumaticos").update({ posicion_actual: r.destino }).eq("cliente_id", cliente_id).eq("numero_fuego", a.numero_fuego).eq("equipo_actual", equipo_id);
    } else {
      await sb.from("neumaticos").update({ posicion_actual: r.destino }).eq("cliente_id", cliente_id).eq("numero_fuego", a.numero_fuego).eq("equipo_actual", equipo_id);
    }
    const { error } = await sb.from("cambio_detalle").insert(detalle);
    if (error) throw error;
  } else if (kind === "intervencion") {
    const { error } = await sb.from("intervenciones").insert(item);
    if (error) throw error;
    if (item.tipo === "regulacion_psi" && item.psi_nuevo != null && item.numero_fuego) {
      await sb.from("neumaticos").update({ psi_actual: item.psi_nuevo }).eq("cliente_id", cliente_id).eq("numero_fuego", item.numero_fuego);
    }
  } else if (kind === "extras") {
    // Requerimiento 2: alargadera/checkpoint por posicion -- estado persistente
    // del neumatico, no un evento puntual (no pasa por intervenciones).
    const cambios = {};
    if (item.alargadera != null) cambios.alargadera = item.alargadera;
    if (item.checkpoint != null) cambios.checkpoint = item.checkpoint;
    const { error } = await sb.from("neumaticos").update(cambios).eq("cliente_id", cliente_id).eq("numero_fuego", item.numero_fuego);
    if (error) throw error;
  }
}
// Requerimiento 2 (fix critico): persistChecklist en mecanico.html arma
// posiciones_alerta SOLO con {recomendaciones, discrepancias_neumaticos,
// tareas_extra} a partir del checklist local (que nunca tuvo tareas_diferidas
// para empezar). Si esto se escribiera como UPDATE directo pisando toda la
// columna, cada vez que el mecanico toca cualquier checkbox borraria las
// tareas que el mismo (o el Admin) ya habian mandado a Pendiente en esa
// misma receta -- el bug de "se pierden las tareas pendientes". Se lee la
// fila fresca justo antes de escribir y se mergea, preservando
// tareas_diferidas (y cualquier otra clave) que no vengan en data.posiciones_alerta.
async function enviarCambioChecklist(data) {
  const { data: fresh, error: eFresh } = await sb.from("auditorias_receta").select("posiciones_alerta").eq("id", data.receta_id).maybeSingle();
  if (eFresh) throw eFresh;
  const paFresca = (fresh && fresh.posiciones_alerta) || {};
  const { error } = await sb.from("auditorias_receta").update({ posiciones_alerta: { ...paFresca, ...data.posiciones_alerta } }).eq("id", data.receta_id);
  if (error) throw error;
}
async function enviarCambioCierre(data) {
  const { error } = await sb.from("cambios_neumaticos").update({
    hora_salida: data.hora_salida, observaciones: data.observaciones,
    ruedas_torqueadas: data.ruedas_torqueadas, psi_regulados: data.psi_regulados
  }).eq("id_cambio", data.id_cambio);
  if (error) throw error;
  await sb.from("equipos").update({ kilometros: data.kilometraje }).eq("id_equipo", data.equipo_id);
  if (data.recetaUpdate && data.recetaUpdate.id) {
    const { error: e2 } = await sb.from("auditorias_receta").update({
      estado: data.recetaUpdate.estado, tareas_cumplidas: data.recetaUpdate.tareas_cumplidas, tareas_pendientes: data.recetaUpdate.tareas_pendientes
    }).eq("id", data.recetaUpdate.id);
    if (e2) console.error("No se pudo actualizar el estado del instructivo", e2);
  }
}
// Fix 3: neumaticos.estado_actual pasa a "en_uso" apenas se monta (para
// cualquier origen: nuevo/transito/recauchado) y no vuelve a cambiar, asi
// que no sirve para saber si el neumatico montado hoy en un equipo es
// recauchado o no. El origen real (nuevo/transito/recauchado) solo queda
// en cambio_detalle.estado, seteado al montar (ver enviarCambioItem/
// enviarCambio, tipo='entra'). Se busca el ultimo para ese numero_fuego.
async function fetchOrigenNeumatico(numeroFuego) {
  if (!numeroFuego) return null;
  const { data, error } = await sb.from("cambio_detalle").select("estado")
    .eq("numero_fuego", numeroFuego).eq("tipo", "entra").not("estado", "is", null)
    .order("creado_en", { ascending: false }).limit(1);
  if (error || !data || !data.length) return null;
  return data[0].estado;
}
async function insertAlerta(a) {
  const { error } = await sb.from("alertas").insert(a);
  if (error) console.error("No se pudo registrar alerta", error);
}
// "Enum" de bodegas/estados de neumaticos (documentacion — neumaticos.bodega
// y estado_actual son TEXT libres en la base, sin CHECK constraint, ver
// migrations.sql bloques 20a/24). Mandar a NFU es terminal: sin mas
// transiciones desde ahi salvo correccion manual de SuperAdmin.
const BODEGA_ESTADOS = {
  NUEVO: "nuevo", TRANSITO: "transito", RECAUCHADO: "recauchado",
  RETIRO_DESGASTE: "retiro_desgaste", RETIRO_DANO: "retiro_dano", RETIRO_OTRO: "retiro_otro",
  PARA_RECAUCHAR: "para_recauchar", REPARACION: "reparacion", NFU: "nfu",
  // Requerimiento: los neumaticos montados en un equipo ya no quedan con
  // bodega=NULL (imposible de contar/filtrar de forma directa) -- pasan a
  // esta bodega explicita, en paralelo a equipo_actual/posicion_actual que
  // siguen siendo la fuente de verdad de EN QUE equipo/posicion estan.
  EN_EQUIPO: "en_equipo"
};
// Requerimiento: bloqueo estricto de transferencia a Transito para
// neumaticos con MM<=3, para TODAS las empresas (La Portada/ELB/BYS). Unica
// excepcion: SuperAdmin, para correcciones operativas de inventario. Se
// llama desde la funcion centralizada de cambio de bodega/estado
// (actualizarNeumaticoSale, mas abajo) y desde accionMoverBodega en
// admin.html, para que la regla se aplique parejo sin importar el origen
// de la transicion (mecanico.html o Maestros > Inventario).
function validarDestinoTransito(mm, esSuperAdmin) {
  if (esSuperAdmin) return;
  if (mm != null && mm <= 3) {
    throw new Error("No se puede mover a Tránsito un neumático con 3 mm o menos.");
  }
}
async function actualizarNeumaticoSale(clienteId, s) {
  // destino = motivo de salida: transito | reparacion | retiro_desgaste |
  // retiro_dano | retiro_otro (ver BODEGA_ESTADOS mas arriba y RetiroModal en
  // mecanico.html). bodega y estado_actual quedan iguales al destino en todos
  // los casos (spec del flujo de salida/retiro reestructurado).
  const destino = s.motivo;
  // Regla de negocio: mecanico.html nunca opera como SuperAdmin -- esta es
  // la ultima linea de defensa si por algun motivo el bloqueo del lado del
  // mecanico (ejecutarSalida) se salteara.
  if (destino === "transito") validarDestinoTransito(s.milimetros, false);
  const bodega = destino;
  const estado = destino;
  const { data: existente } = await sb.from("neumaticos").select("*").eq("cliente_id", clienteId).eq("numero_fuego", s.numero_fuego).maybeSingle();
  if (existente) {
    const { error } = await sb.from("neumaticos").update({ estado_actual: estado, bodega, equipo_actual: null, posicion_actual: null }).eq("id_neumatico", existente.id_neumatico);
    if (error) throw error;
  } else {
    const { error } = await sb.from("neumaticos").insert({ id_neumatico: uuid(), numero_fuego: s.numero_fuego, cliente_id: clienteId, estado_actual: estado, bodega, equipo_actual: null, posicion_actual: null, fecha_ingreso: todayISO(), activo: true });
    if (error) throw error;
  }
}
async function actualizarNeumaticoEntra(clienteId, equipoId, en) {
  // Montaje: el neumatico queda montado en el equipo -> estado_actual='en_uso',
  // bodega=BODEGA_ESTADOS.EN_EQUIPO. El origen del montaje (nuevo/transito/
  // recauchado) queda registrado en cambio_detalle.estado; en.tipo es el tipo
  // real del neumatico (direccional/traccional/eje_libre, ver
  // inferirTipoNeumatico en mecanico.html) y SI se graba en neumaticos.tipo
  // (Bug 1/2) -- si ya tenia un tipo cargado de antes (bodega 'nuevo' con
  // entrada valorizada) se lo dejamos, salvo que en.tipo traiga uno mejor.
  // Objetivo 3 (rehidratacion): el PSI/MM que el mecanico tipeo al montar
  // tiene que quedar en `neumaticos` (no solo en cambio_detalle/posData en
  // memoria) -- si no, un F5 antes de la proxima auditoria pierde esos
  // valores del mapa (construirPosDataDesdeEquipo los lee de aca primero).
  const { data: existente } = await sb.from("neumaticos").select("*").eq("cliente_id", clienteId).eq("numero_fuego", en.numero_fuego).maybeSingle();
  if (existente) {
    const update = { estado_actual: "en_uso", bodega: BODEGA_ESTADOS.EN_EQUIPO, equipo_actual: equipoId, posicion_actual: en.posicion || null };
    if (en.tipo) update.tipo = en.tipo;
    if (en.psi != null) update.psi_actual = en.psi;
    if (en.milimetros != null) update.milimetros = en.milimetros;
    const { error } = await sb.from("neumaticos").update(update).eq("id_neumatico", existente.id_neumatico);
    if (error) throw error;
  } else {
    const { error } = await sb.from("neumaticos").insert({
      id_neumatico: uuid(), numero_fuego: en.numero_fuego, cliente_id: clienteId,
      marca: en.marca || null, modelo: en.modelo || null, medida: en.medida || null, tipo: en.tipo || null,
      psi_actual: en.psi != null ? en.psi : null, milimetros: en.milimetros != null ? en.milimetros : null,
      estado_actual: "en_uso", bodega: BODEGA_ESTADOS.EN_EQUIPO,
      equipo_actual: equipoId, posicion_actual: en.posicion || null, fecha_ingreso: todayISO(), activo: true
    });
    if (error) throw error;
  }
}
// Montaje "No tiene N° de fuego" con auto-asignacion de stock (ver
// asignarAutomatico en mecanico.html): la fila de bodega que se estaba
// descontando (id_neumatico_origen) tenia un numero_fuego provisorio
// (placeholder de la carga por lote, o dato viejo). En vez de dejarla huerfana
// en bodega y crear una fila nueva bajo el codigo recien generado (lo que
// haria actualizarNeumaticoEntra al no encontrar coincidencia por
// numero_fuego), se renombra esa misma fila al codigo oficial y se monta.
async function renombrarNeumaticoOrigen(idNeumaticoOrigen, equipoId, en) {
  const update = {
    numero_fuego: en.numero_fuego, estado_actual: "en_uso", bodega: BODEGA_ESTADOS.EN_EQUIPO,
    equipo_actual: equipoId, posicion_actual: en.posicion || null
  };
  if (en.tipo) update.tipo = en.tipo;
  if (en.marca) update.marca = en.marca;
  if (en.modelo) update.modelo = en.modelo;
  if (en.medida) update.medida = en.medida;
  if (en.psi != null) update.psi_actual = en.psi;
  if (en.milimetros != null) update.milimetros = en.milimetros;
  const { error } = await sb.from("neumaticos").update(update).eq("id_neumatico", idNeumaticoOrigen);
  if (error) throw error;
}
window.addEventListener("online", () => syncQueue());
setInterval(() => { if (navigator.onLine) syncQueue(); }, 15000);

// Background Sync (best-effort): el SW no tiene acceso a localStorage, asi
// que no puede sincronizar la cola por si solo. Lo unico que puede hacer es
// avisarle a las pestanas abiertas ("mosa-sync") para que reintenten. En
// Safari/iOS esto no tiene ningun efecto (no soportan Background Sync API);
// ahi la sincronizacion sigue dependiendo solo del listener "online" y del
// setInterval de arriba mientras la app esta abierta.
if ("serviceWorker" in navigator && "SyncManager" in window) {
  navigator.serviceWorker.ready.then(reg => reg.sync.register("mosa-sync").catch(() => {}));
}
if (navigator.serviceWorker) {
  navigator.serviceWorker.addEventListener("message", (e) => {
    if (e.data && e.data.type === "mosa-sync") syncQueue();
  });
}

/* =====================================================================
   CHECK DIARIO — campos de conteo y comparación de inventario
===================================================================== */
const NEUMATICO_FIELDS = [
  { key: "nuevos", label: "Nuevos", bodega: "nuevo" }, { key: "transito", label: "Tránsito", bodega: "transito" },
  { key: "recauchados", label: "Recauchados", bodega: "recauchado" }, { key: "reparar", label: "En reparación", bodega: "reparacion" }
];
const PATIO_FIELDS = [
  { key: "llantas_am_aluminio", label: "Americana aluminio" }, { key: "llantas_am_fierro", label: "Americana fierro" },
  { key: "llantas_eu_aluminio", label: "Europea aluminio" }, { key: "llantas_eu_fierro", label: "Europea fierro" }
];
const ALL_STOCK_FIELDS = [...NEUMATICO_FIELDS, ...PATIO_FIELDS];

// Compara el conteo fisico del mecanico contra las 4 bodegas que se cuentan
// a mano en el check diario (nuevo/transito/recauchado/reparacion). Las demas
// bodegas (retiro_desgaste, retiro_dano, retiro_otro, para_recauchar, nfu) son estados
// intermedios que administra el Admin y no se cuentan aca.
// Fix 2: fuente unica de verdad para el conteo de neumaticos por bodega —
// usada por el check diario, el reconteo al cierre, Maestros>Inventario del
// Admin y el stock rapido del Dashboard, para que todos muestren el mismo
// numero para la misma bodega. Solo cuenta neumaticos activos con bodega
// asignada (no filtra por equipo_actual: un neumatico "sucio" que quedo con
// equipo_actual Y bodega a la vez cuenta igual en ambos lados, a proposito,
// para no repetir la inconsistencia que causaba el bug).
async function getInventarioNeumaticos(clienteId) {
  let q = sb.from("neumaticos").select("bodega").eq("activo", true).not("bodega", "is", null);
  q = filtroCliente(q, clienteId);
  const { data, error } = await q;
  if (error) throw error;
  const conteo = {};
  (data || []).forEach(n => { conteo[n.bodega] = (conteo[n.bodega] || 0) + 1; });
  return conteo;
}
async function compararInventarioNeumaticos(clienteId, checkTotales) {
  const sistema = await getInventarioNeumaticos(clienteId);
  const labels = { nuevo: "Neumáticos nuevos", transito: "Neumáticos en tránsito", recauchado: "Neumáticos recauchados", reparacion: "Neumáticos en reparación" };
  const diffs = [];
  for (const bucket of ["nuevo", "transito", "recauchado", "reparacion"]) {
    const sis = sistema[bucket] || 0;
    if (checkTotales[bucket] !== sis) diffs.push({ bucket, label: labels[bucket], sistema: sis, fisico: checkTotales[bucket] });
  }
  return diffs;
}

// Requerimiento 2: catalogo de herramientas de la empresa para el Paso 3 del
// Check Diario -- reusa herramientas_inventario (mismo catalogo que
// administra Maestros > Herramientas en el Admin), en vez de la lista
// hardcodeada TOOLS_CHECKLIST. Devuelve solo los nombres, en el mismo orden
// que antes (alfabetico) para que el checklist se vea estable.
async function fetchHerramientasCatalogo(clienteId) {
  const { data, error } = await sb.from("herramientas_inventario").select("nombre").eq("cliente_id", clienteId).eq("activo", true).order("nombre");
  if (error) throw error;
  return (data || []).map(h => h.nombre);
}
// Compara el conteo fisico de herramientas contra herramientas_inventario. Si
// el cliente no tiene ninguna herramienta cargada en esa tabla todavia, no hay
// nada contra que comparar: se devuelve [] sin generar discrepancias ni error.
async function compararHerramientasInventario(clienteId, toolsCounted) {
  const { data: herr, error } = await sb.from("herramientas_inventario").select("nombre,cantidad").eq("cliente_id", clienteId).eq("activo", true);
  if (error) throw error;
  if (!herr || !herr.length) return [];
  const sistemaPorNombre = {};
  herr.forEach(h => { sistemaPorNombre[h.nombre] = h.cantidad; });
  const diffs = [];
  for (const nombre of Object.keys(sistemaPorNombre)) {
    const fisico = toolsCounted[nombre] != null ? toolsCounted[nombre] : 0;
    const sistema = sistemaPorNombre[nombre];
    if (fisico !== sistema) diffs.push({ nombre, sistema, fisico });
  }
  return diffs;
}
async function registrarDiscrepanciasHerramientas(clienteId, mecanicoId, fecha, diffs) {
  const rows = diffs.map(d => ({
    id: uuid(), origen: "check_diario", tipo_item: "herramienta", item_detalle: d.nombre,
    valor_sistema: d.sistema, valor_fisico: d.fisico, diferencia: d.fisico - d.sistema,
    tipo_discrepancia: d.fisico > d.sistema ? "positiva" : "negativa",
    cliente_id: clienteId, mecanico_id: mecanicoId, fecha
  }));
  const alertas = diffs.map(d => ({
    id: uuid(), cliente_id: clienteId, equipo_id: null, mecanico_id: mecanicoId,
    tipo: "discrepancia_inventario", severidad: "rojo", titulo: `Discrepancia herramienta — ${d.nombre}`,
    descripcion: `${d.nombre}: sistema ${d.sistema} · contado ${d.fisico}`,
    leida_mecanico: true, leida_admin: false, leida_superadmin: false
  }));
  // Encolado igual que registrarDiscrepancias (neumaticos): si el mecanico esta
  // offline al cerrar el check diario, estas filas no deben perderse.
  pushQueue({ id: uuid(), tipo: "discrepancia", clienteId, ts: Date.now(), data: { rows, alertas } });
  syncQueue();
  return rows.map(r => r.id);
}
async function registrarDiscrepancias(clienteId, mecanicoId, fecha, diffs) {
  const rows = diffs.map(d => ({
    id: uuid(), origen: "check_diario", tipo_item: "neumatico", item_detalle: d.label,
    valor_sistema: d.sistema, valor_fisico: d.fisico, diferencia: d.fisico - d.sistema,
    cliente_id: clienteId, mecanico_id: mecanicoId, fecha
  }));
  const alerta = {
    id: uuid(), cliente_id: clienteId, equipo_id: null, mecanico_id: mecanicoId,
    tipo: "discrepancia_inventario", severidad: "rojo", titulo: "Discrepancia en el check diario",
    descripcion: diffs.map(d => `${d.label}: sistema ${d.sistema} · contado ${d.fisico}`).join(" · "),
    leida_mecanico: true, leida_admin: false, leida_superadmin: false
  };
  // Encolado (no llamada directa a sb): si el mecanico esta offline al
  // terminar el check diario, estas discrepancias/alerta no deben perderse.
  pushQueue({ id: uuid(), tipo: "discrepancia", clienteId, ts: Date.now(), data: { rows, alerta } });
  syncQueue();
  return rows.map(r => r.id);
}
// Requerimiento: comentario individual por item de discrepancia (antes era un
// unico texto aplicado a todas las filas por igual). comentariosPorId es un
// mapa { idDiscrepancia: texto } -- cada fila de discrepancias_inventario ya
// tiene su propia columna observacion_mecanico, asi que solo hace falta
// actualizar cada una con su comentario puntual (o dejarla sin tocar si el
// mecanico no escribio nada para ese item en particular).
async function guardarComentariosDiscrepancias(comentariosPorId) {
  const entries = Object.entries(comentariosPorId || {}).filter(([id, texto]) => texto && texto.trim());
  if (!entries.length) return;
  await Promise.all(entries.map(([id, texto]) => sb.from("discrepancias_inventario").update({ observacion_mecanico: texto.trim() }).eq("id", id)));
}
async function marcarInicioJornada(clienteId, mecanicoId, fecha, horaInicio) {
  // Mismo bug que construirResumenJornada: .maybeSingle() rompe si el
  // mecanico ya tiene 2+ cierre_dia para la fecha (ej. desbloqueo del Admin
  // crea un turno nuevo) -- toma el mas reciente por creado_en.
  const { data: existentes } = await sb.from("cierre_dia").select("id").eq("mecanico_id", mecanicoId).eq("fecha", fecha).order("creado_en", { ascending: false }).limit(1);
  const existente = existentes && existentes[0];
  if (existente) {
    await sb.from("cierre_dia").update({ hora_inicio: horaInicio }).eq("id", existente.id);
  } else {
    await sb.from("cierre_dia").insert({
      id: uuid(), cliente_id: clienteId, mecanico_id: mecanicoId, fecha, hora_inicio: horaInicio,
      auditorias_realizadas: 0, cambios_realizados: 0, regulaciones_psi: 0, retorqueos: 0, rotaciones: 0, reparaciones: 0, cerrado: false
    });
  }
}

/* =====================================================================
   RECONTEO DE STOCK AL CIERRE — reusa NEUMATICO_FIELDS del check diario;
   las llantas se comparan contra insumos (tipo='llanta') en vez de
   neumaticos por bodega.
===================================================================== */
const LLANTA_CIERRE_FIELDS = [
  { key: "americana_aluminio", label: "Americana aluminio" }, { key: "americana_fierro", label: "Americana fierro" },
  { key: "europea_aluminio", label: "Europea aluminio" }, { key: "europea_fierro", label: "Europea fierro" }
];

async function compararStockCierre(clienteId, totalesNeumaticos, totalesLlantas) {
  const neuDiffs = await compararInventarioNeumaticos(clienteId, totalesNeumaticos);
  // insumos tiene filas duplicadas preexistentes (mismo cliente_id+tipo+subtipo,
  // distinto id) - se toma la mas antigua por subtipo (mismo criterio que el
  // resto del proyecto: nunca maybeSingle() para "la fila con esta clave").
  const { data: ins, error } = await sb.from("insumos").select("subtipo,cantidad,creado_en")
    .eq("cliente_id", clienteId).eq("tipo", "llanta").eq("activo", true).order("creado_en", { ascending: true });
  if (error) throw error;
  const sistemaPorSubtipo = {};
  (ins || []).forEach(i => { if (sistemaPorSubtipo[i.subtipo] === undefined) sistemaPorSubtipo[i.subtipo] = i.cantidad; });
  const llantaDiffs = [];
  for (const f of LLANTA_CIERRE_FIELDS) {
    const sistema = sistemaPorSubtipo[f.key] != null ? sistemaPorSubtipo[f.key] : 0;
    const fisico = totalesLlantas[f.key] || 0;
    if (fisico !== sistema) llantaDiffs.push({ subtipo: f.key, label: f.label, sistema, fisico });
  }
  return { neuDiffs, llantaDiffs };
}

// Requerimiento: cada diff puede traer su propio "comentario" (comentario
// individual por item, cargado en la pantalla de discrepancias del cierre) en
// vez de un unico texto aplicado a todas las filas -- ver CierreDelDia en
// mecanico.html.
async function registrarDiscrepanciasCierre(clienteId, mecanico, fecha, neuDiffs, llantaDiffs) {
  const rows = [];
  const alertas = [];
  if (neuDiffs.length) {
    neuDiffs.forEach(d => rows.push({
      id: uuid(), origen: "check_diario", tipo_item: "neumatico", item_detalle: d.bucket,
      valor_sistema: d.sistema, valor_fisico: d.fisico, diferencia: d.fisico - d.sistema,
      tipo_discrepancia: d.fisico > d.sistema ? "positiva" : "negativa",
      cliente_id: clienteId, mecanico_id: mecanico.id, fecha, observacion_mecanico: (d.comentario && d.comentario.trim()) || null
    }));
    alertas.push({
      id: uuid(), cliente_id: clienteId, equipo_id: null, mecanico_id: mecanico.id,
      tipo: "discrepancia_inventario", severidad: "rojo", titulo: `Discrepancia stock al cierre — ${mecanico.nombre}`,
      descripcion: neuDiffs.map(d => `${d.label}: sistema ${d.sistema} · contado ${d.fisico}`).join(" · "),
      leida_mecanico: true, leida_admin: false, leida_superadmin: false
    });
  }
  if (llantaDiffs.length) {
    llantaDiffs.forEach(d => rows.push({
      id: uuid(), origen: "check_diario", tipo_item: "llanta", item_detalle: d.subtipo,
      valor_sistema: d.sistema, valor_fisico: d.fisico, diferencia: d.fisico - d.sistema,
      tipo_discrepancia: d.fisico > d.sistema ? "positiva" : "negativa",
      cliente_id: clienteId, mecanico_id: mecanico.id, fecha, observacion_mecanico: (d.comentario && d.comentario.trim()) || null
    }));
    alertas.push({
      id: uuid(), cliente_id: clienteId, equipo_id: null, mecanico_id: mecanico.id,
      tipo: "discrepancia_inventario", severidad: "rojo", titulo: `Discrepancia llanta al cierre — ${mecanico.nombre}`,
      descripcion: llantaDiffs.map(d => `${d.label}: sistema ${d.sistema} · contado ${d.fisico}`).join(" · "),
      leida_mecanico: true, leida_admin: false, leida_superadmin: false
    });
  }
  if (rows.length) {
    pushQueue({ id: uuid(), tipo: "discrepancia", clienteId, ts: Date.now(), data: { rows, alertas } });
    syncQueue();
  }
  return rows.length;
}

/* =====================================================================
   ALERTA DE HORAS EXTRAS — se dispara una sola vez por dia (localStorage
   alerta_horas_extras_enviada_hoy), comparando NOW() contra
   check_diario.hora_inicio del turno de hoy vs config_cliente.horas_jornada_normal.
===================================================================== */
async function verificarHorasExtras(clienteId, user, cfg) {
  const horasNormal = cfg.horas_jornada_normal != null ? parseFloat(cfg.horas_jornada_normal) : 9;
  const { data, error } = await sb.from("check_diario").select("hora_inicio")
    .eq("bultero_id", user.id).eq("fecha", todayISO()).order("creado_en", { ascending: false }).limit(1);
  if (error) throw error;
  const horaInicio = data && data[0] ? data[0].hora_inicio : null;
  if (!horaInicio) return null;
  const [hh, mm] = horaInicio.split(":").map(Number);
  const inicio = new Date();
  inicio.setHours(hh, mm, 0, 0);
  const diffMs = Date.now() - inicio.getTime();
  if (diffMs < 0) return null;
  const diffHoras = diffMs / 3600000;
  if (diffHoras <= horasNormal) return null;
  const horasEnteras = Math.floor(diffHoras);
  const minutos = Math.round((diffHoras - horasEnteras) * 60);
  pushQueue({
    id: uuid(), tipo: "alerta", clienteId, ts: Date.now(), data: {
      id: uuid(), cliente_id: clienteId, equipo_id: null, mecanico_id: user.id,
      tipo: "horas_extras", severidad: "amarillo", titulo: `Horas extras — ${user.nombre}`,
      descripcion: `El mecánico lleva ${horasEnteras}hs ${minutos}min trabajando. Hora inicio: ${horaInicio}`,
      leida_mecanico: false, leida_admin: false, leida_superadmin: false
    }
  });
  syncQueue();
  return { horasNormal, horasEnteras, minutos, horaInicio };
}

/* =====================================================================
   ESTADO VISUAL (compartido: mapa de neumaticos y alertas)
===================================================================== */
function statusColor(s) { return s === "alerta" ? "red" : s === "atencion" ? "amber" : "green"; }
function statusLabel(s) { return s === "alerta" ? "Con alertas" : s === "atencion" ? "Atención" : "Al día"; }

/* =====================================================================
   GENERADOR DE RECOMENDACIONES (receta)
===================================================================== */
// Requerimiento: Motor de Reglas y Escala de Prioridades de Tareas.
// Jerarquia ESTRICTA de absorcion (una posicion nunca recibe dos tareas
// contradictorias): P1 Retiro obligatorio (<=3mm) > P2 Cambio preventivo
// (alerta pero >3mm) > P3 Desgaste irregular > P4 Rotacion por eje > P5
// Calibrar PSI. Las prioridades mas altas "absorben" (suprimen) las
// recomendaciones mas bajas que ya no tienen sentido sobre ese neumatico:
//  - P1 absorbe PSI y rotacion sobre ESA posicion (no tiene sentido
//    calibrar o rotar un neumatico que hay que dar de baja ya).
// Bug reportado en vivo (JSK994, eje T): P4 NO absorbe PSI -- la rotacion
// marca TODO el eje (posRotacion incluye cada posicion del grupo, no solo
// la que causo el desgaste desparejo), asi que si tambien suprimiera PSI
// ahi se tapaban alertas reales de presion en posiciones del eje que ni
// siquiera van a moverse (ej. P3 con 64psi quedaba sin tarea solo porque
// P4, en el mismo eje, disparo la rotacion). El PSI de cada posicion es un
// problema independiente del desgaste/la rotacion, asi que Prioridad 5
// SIEMPRE evalua sin importar posRotacion (solo se salta por P1 o autoinflado).
function generarRecomendaciones(posData, axleCfg, equipoTipo, cfg) {
  const recs = [];
  const posicionesAlerta = [];
  Object.values(posData).forEach(d => {
    if (d.status === "alerta" || d.status === "atencion") posicionesAlerta.push({ posicion: d.posicion, status: d.status, motivos: d.motivos });
  });

  // ---- Prioridad 1 (Critica): retiro obligatorio, mm <= 3 ----
  const posRetiroObligatorio = new Set();
  Object.values(posData).filter(d => d.minMM != null && d.minMM <= 3).sort((a, b) => a.posicion - b.posicion)
    .forEach(d => {
      posRetiroObligatorio.add(d.posicion);
      recs.push({ id: uuid(), key: "rec_retiro_obligatorio", texto: `RETIRO OBLIGATORIO en P${d.posicion} (${d.minMM} mm) — Enviar a Bodega/Bajas` });
    });

  // ---- Prioridad 2 (Cambio preventivo): zona de alerta por mm, pero > 3mm.
  // Si ya cayo en Prioridad 1 no se duplica la tarea sobre la misma posicion. ----
  Object.values(posData)
    .filter(d => !posRetiroObligatorio.has(d.posicion) && d.status === "alerta" && (d.motivos || []).some(m => m.startsWith("mm")))
    .sort((a, b) => a.posicion - b.posicion)
    .forEach(d => recs.push({ id: uuid(), key: "rec_cambiar_neumaticos", texto: `Cambiar neumático en P${d.posicion} (${d.minMM} mm)` }));

  // ---- Prioridad 3 (Desgaste irregular) ----
  Object.values(posData).filter(d => d.tipo_desgaste === "irregular").sort((a, b) => a.posicion - b.posicion)
    .forEach(d => recs.push({ id: uuid(), key: "rec_revisar_irregular", texto: `Revisar / rotar posición P${d.posicion} (desgaste irregular)` }));

  // ---- Prioridad 4 (Rotacion por eje): un eje con alguna posicion en
  // retiro obligatorio no rota -- no tiene sentido rotar un neumatico que
  // hay que dar de baja, y el resto del eje ya no forma un patron valido
  // de rotacion sin ese neumatico. ----
  const posRotacion = new Set();
  axleCfg.groups.forEach((grupo, i) => {
    if (grupo.some(p => posRetiroObligatorio.has(p))) return;
    const mms = grupo.map(p => posData[p] && posData[p].minMM).filter(v => v != null);
    if (mms.length < 2) return;
    const max = Math.max(...mms), min = Math.min(...mms);
    if (max > 0 && ((max - min) / max) * 100 >= cfg.mm_rotacion_pct) {
      grupo.forEach(p => { if (posData[p]) posRotacion.add(p); });
      const row = axleCfg.rows[i];
      const label = row ? row.label : `Eje ${i + 1}`;
      // Bug de seleccion/accion masiva en Tareas Pendientes: estos ids eran
      // deterministicos ("psi_"+pos, "cambiar_"+pos, "rot_"+i, etc.), asi que
      // dos tareas generadas en distintas auditorias para la misma posicion/
      // eje terminaban con el MISMO id al consolidarse en un solo checklist
      // (ver consolidarTareasPendientes) -- eso hacia que tildar o derivar
      // una tarea a Pendiente afectara a todas las que compartian ese id.
      // Cada tarea ahora nace con un uuid propio, unico e independiente.
      // Requerimiento (Textos Oficiales): el texto de la tarea de rotacion es
      // EXACTAMENTE esta plantilla, sin sufijos -- la absorcion de PSI (P4
      // absorbe la calibracion en el origen del eje que rota) es una regla
      // de generacion (no se crea la tarea rec_calibrar_psi para esa
      // posicion, ver Prioridad 5 mas abajo), no un agregado de texto.
      if (row && row.type === "D") recs.push({ id: uuid(), key: "rec_rotar_delanteros", texto: `Rotar neumáticos delanteros (desgaste desparejo, eje ${label})` });
      else recs.push({ id: uuid(), key: equipoTipo === "SEMI" ? `rec_rotar_semi_e${i + 1}` : "rec_rotar_traccionales", texto: `Rotar neumáticos del eje ${label} (desgaste desparejo)` });
    }
  });

  // ---- Prioridad 5 (Calibrar PSI): solo se omite si esa posicion se retira
  // (P1) o si su eje tiene autoinflado. Bug reportado: antes tambien se
  // omitia si la posicion estaba en posRotacion, pero esa marca cubre TODO
  // el eje que rota (ver arriba), no solo la posicion que efectivamente se
  // mueve -- eso tapaba alertas reales de PSI en posiciones del eje que ni
  // siquiera van a cambiar de lugar (ej. P3 con 64psi en un eje T que rota
  // por el desgaste de P4). El PSI de una posicion es un problema real
  // independiente de si su eje rota o no, asi que ya no se absorbe. ----
  Object.values(posData)
    .filter(d => {
      if (posRetiroObligatorio.has(d.posicion)) return false;
      if (tieneAutoinflado(axleCfg, d.posicion)) return false;
      return (d.motivos || []).some(m => m.startsWith("psi"));
    })
    .sort((a, b) => a.posicion - b.posicion)
    .forEach(d => recs.push({ id: uuid(), key: "rec_calibrar_psi", texto: `Calibrar presión de aire en P${d.posicion} (actual ${d.psi} psi)` }));

  // ---- Prioridad 6 (Baja): Checkpoint obligatorio -- se procesa DESPUES de
  // retiros/cambios/irregular/rotacion/PSI (todas las prioridades mas altas),
  // sin absorcion (una posicion puede necesitar checkpoint Y estar en
  // cualquiera de las otras prioridades a la vez, no son excluyentes). Solo
  // aplica a ruedas externas/sencillas -- la interna de una dupla usa
  // Alargadera, no Checkpoint (mismo criterio que PosicionModal/TireInfoModal).
  Object.values(posData)
    .filter(d => d.numero_fuego && d.checkpoint === false && !esPosicionInterna(axleCfg, d.posicion))
    .sort((a, b) => a.posicion - b.posicion)
    .forEach(d => recs.push({ id: uuid(), key: "rec_colocar_checkpoint", texto: `Colocar checkpoint obligatorio en P${d.posicion}` }));

  if (!recs.length) recs.push({ id: uuid(), key: null, texto: "Todo en orden, sin tareas pendientes" });
  return { recs, posicionesAlerta };
}

/* =====================================================================
   HOJA DE CAMBIO — bodega, storage, motivos de retiro
===================================================================== */
async function fetchNeumaticosBodega(clienteId, bodega) {
  const { data, error } = await sb.from("neumaticos").select("*").eq("cliente_id", clienteId).eq("bodega", bodega).eq("activo", true).limit(200);
  if (error) throw error;
  return data || [];
}

async function subirFotoCheckpoint(clienteId, pos, file) {
  const path = `${clienteId}/${Date.now()}_p${pos}_${file.name}`;
  const { error } = await sb.storage.from("checkpoints").upload(path, file, { upsert: true });
  if (error) throw error;
  const { data } = sb.storage.from("checkpoints").getPublicUrl(path);
  return data.publicUrl;
}
// Requerimiento: evidencia fotografica obligatoria al retirar un neumatico
// por Daño/Otro (RetiroModal, mecanico.html) -- mismo patron que
// subirFotoCheckpoint, bucket propio para no mezclar con las fotos de
// checkpoint de montaje.
async function subirFotoRetiro(clienteId, pos, file) {
  const path = `${clienteId}/${Date.now()}_p${pos}_${file.name}`;
  const { error } = await sb.storage.from("neumaticos-evidencia").upload(path, file, { upsert: true });
  if (error) throw error;
  const { data } = sb.storage.from("neumaticos-evidencia").getPublicUrl(path);
  return data.publicUrl;
}
// Requerimiento: evidencia fotografica obligatoria cuando el mecanico marca
// "Desgaste Irregular" en la Auditoria (PosicionModal, mecanico.html).
// Reusa el mismo bucket 'neumaticos-evidencia' que subirFotoRetiro (mismas
// policies de storage ya habilitadas para anon, ver migrations.sql bloque 42)
// para no requerir crear un bucket nuevo a mano.
async function subirFotoDesgasteIrregular(clienteId, pos, file) {
  const path = `${clienteId}/${Date.now()}_p${pos}_desgaste_${file.name}`;
  const { error } = await sb.storage.from("neumaticos-evidencia").upload(path, file, { upsert: true });
  if (error) throw error;
  const { data } = sb.storage.from("neumaticos-evidencia").getPublicUrl(path);
  return data.publicUrl;
}

const RETIRO_MOTIVOS = [
  { slug: "desgaste_normal", label: "Desgaste normal" },
  { slug: "dano", label: "Daño" },
  { slug: "otro", label: "Otro" }
];

/* =====================================================================
   COMPARACION DE NEUMATICOS (auditoria vs sistema)
   Por cada posicion auditada busca el neumatico que el sistema tiene
   registrado en ese equipo/posicion y compara numero_fuego / marca /
   medida. numero_fuego siempre se compara (si el sistema no tiene nada en
   esa posicion, es un neumatico no registrado). marca/medida solo se
   comparan cuando el sistema tiene un valor cargado, para no generar ruido
   con los neumaticos viejos que todavia tienen marca/medida en null.
===================================================================== */
const CAMPO_LABELS = { numero_fuego: "N° de fuego", marca: "marca", medida: "medida" };
function normStr(v) { return (v == null ? "" : String(v)).trim().toLowerCase(); }
async function compararNeumaticosAuditoria(clienteId, equipoId, posData) {
  // Requerimiento: linea base sin discrepancias falsas -- en la PRIMERA
  // auditoria de un equipo todavia no hay ningun neumatico vinculado a el en
  // `neumaticos` (equipo_actual nunca se seteo), asi que comparar contra esa
  // tabla vacia marcaria "numero_fuego no coincide" en TODAS las posiciones
  // (sistema="" vs lo que tipeo el mecanico).
  // Bug corregido: antes esto se detectaba consultando si existia alguna fila
  // en `auditorias` para el equipo -- una señal INDIRECTA que puede
  // divergir de la realidad (ej. una auditoria previa que quedo a medio
  // sincronizar y nunca llego a poblar `neumaticos`, o un equipo migrado con
  // historial de auditorias pero sin neumaticos cargados todavia), y en esos
  // casos disparaba discrepancias falsas de "sin registro" en TODAS las
  // posiciones de lo que en la practica seguia siendo la primera carga real.
  // Ahora se consulta DIRECTO la tabla contra la que se va a comparar
  // (`neumaticos` con equipo_actual=este equipo): si no hay ninguna fila
  // todavia, no hay contra que comparar y no se genera discrepancia alguna.
  const { count: yaTieneBase, error: eBase } = await sb.from("neumaticos")
    .select("id_neumatico", { count: "exact", head: true })
    .eq("cliente_id", clienteId).eq("equipo_actual", equipoId).eq("activo", true);
  if (eBase) throw eBase;
  if (!yaTieneBase) return [];
  const { data: neus, error } = await sb.from("neumaticos")
    .select("numero_fuego, marca, medida, posicion_actual")
    .eq("cliente_id", clienteId).eq("equipo_actual", equipoId).eq("activo", true);
  if (error) throw error;
  const porPos = {};
  (neus || []).forEach(n => { if (n.posicion_actual != null) porPos[n.posicion_actual] = n; });
  const discrepancias = [];
  Object.values(posData).forEach(d => {
    if (!d.numero_fuego) return;
    const sis = porPos[d.posicion] || {};
    const campos = [
      { campo: "numero_fuego", sistema: sis.numero_fuego, mecanico: d.numero_fuego, siempre: true },
      { campo: "marca", sistema: sis.marca, mecanico: d.marca, siempre: false },
      { campo: "medida", sistema: sis.medida, mecanico: d.medida, siempre: false }
    ];
    campos.forEach(c => {
      const s = normStr(c.sistema), m = normStr(c.mecanico);
      if (!m) return;                    // el mecanico no cargo ese campo
      if (!c.siempre && !s) return;      // marca/medida: no comparar si el sistema no tiene dato
      if (s !== m) {
        discrepancias.push({
          posicion: d.posicion, campo: c.campo,
          valor_sistema: c.sistema == null ? null : String(c.sistema),
          valor_mecanico: String(c.mecanico),
          aprobada: false, aprobada_por: null, justificacion: null
        });
      }
    });
  });
  return discrepancias;
}

/* =====================================================================
   GUARDADO DE AUDITORIA (encabezado + posiciones + receta)
===================================================================== */
// Requerimiento: "auditoriaCompletada" es el estado de la AUDITORIA en si
// (lecturas de posiciones tomadas y enviadas), independiente del estado del
// instructivo/Hoja de Cambio (recetaEstado). Default true: los 2 call sites
// reales (onContinuar/onCerrar del Instructivo en mecanico.html) siempre
// mandan el posData completo de una auditoria terminada, generen o no tareas
// pendientes. Solo el flujo dev (entrarDevHC, posData vacio) manda false.
async function construirYGuardarAuditoria({ user, clienteId, equipo, cfg, posData, axleCfg, km, checklist, recsInfo, discrepanciasNeumaticos, recetaEstado, auditoriaCompletada = true }) {
  const numero_auditoria = await siguienteNumeroAuditoria(clienteId, cfg).catch(() => String(Date.now()).slice(-6));
  const sistemaTotal = checklist.filter(c => !c.extra).length;
  const cumplidas = checklist.filter(c => !c.extra && c.done).length;
  const pct = sistemaTotal ? Math.round((cumplidas / sistemaTotal) * 100) : 100;
  const flags = {};
  recsInfo.recs.forEach(r => { if (r.key) flags[r.key] = checklist.find(c => c.id === r.id) ? true : false; });

  // Fix 5: validar marca+modelo auditados contra el tipo declarado en el
  // catalogo del cliente (marcas_modelos_cliente), vs el tipo esperado de
  // esa posicion segun configuracion_ejes. No bloquea al mecanico — genera
  // una alerta amarilla para que el Admin decida. Si el cliente no tiene
  // catalogo cargado, no hay nada contra que validar (se salta entero).
  let tiposIncorrectos = [];
  try {
    const catalogo = (await db.fetchMarcasModelosCliente(clienteId)).filter(c => c.activo);
    if (catalogo && catalogo.length) {
      const porClave = {};
      catalogo.forEach(c => { porClave[`${normStr(c.marca)}|${normStr(c.modelo)}`] = c.tipo; });
      Object.values(posData).forEach(d => {
        if (!d.marca || !d.modelo) return;
        const tipoCatalogo = porClave[`${normStr(d.marca)}|${normStr(d.modelo)}`];
        const tipoEsperado = tipoNeumaticoEsperado(equipo, axleCfg, d.posicion);
        if (!tipoCatalogo || !tipoEsperado || tipoCatalogo === tipoEsperado) return;
        tiposIncorrectos.push({ posicion: d.posicion, tipo_alerta: "tipo_incorrecto", tipo_catalogo: tipoCatalogo, tipo_esperado: tipoEsperado, descripcion: `Neumático ${tipoCatalogo} montado en posición ${tipoEsperado}` });
      });
    }
  } catch (e) { console.error("No se pudo validar el catálogo de marcas/modelos", e); }

  const alertasGeneradas = [];
  tiposIncorrectos.forEach(ti => {
    const d = posData[ti.posicion] || {};
    alertasGeneradas.push({
      id: uuid(), cliente_id: clienteId, equipo_id: equipo.id_equipo, mecanico_id: user.id,
      tipo: "tipo_neumatico_incorrecto", severidad: "amarillo",
      titulo: `Tipo incorrecto — ${equipo.patente} pos ${ti.posicion}`,
      descripcion: `Posición ${ti.posicion}: neumático ${d.marca || ""} ${d.modelo || ""} es de tipo ${ti.tipo_catalogo} pero está en posición ${ti.tipo_esperado}`,
      posicion: ti.posicion, numero_fuego: d.numero_fuego || null,
      leida_mecanico: true, leida_admin: false, leida_superadmin: false
    });
  });
  const posiciones = Object.values(posData).map(d => {
    if (d.status !== "ok") {
      alertasGeneradas.push({
        id: uuid(), cliente_id: clienteId, equipo_id: equipo.id_equipo, mecanico_id: user.id,
        tipo: (d.motivos || []).some(m => m.startsWith("mm")) ? (d.status === "alerta" ? "mm_critico" : "mm_bajo") : (d.status === "alerta" ? "psi_bajo" : "psi_alto"),
        severidad: d.status === "alerta" ? "rojo" : "amarillo", titulo: `Posición P${d.posicion} en ${statusLabel(d.status).toLowerCase()}`,
        descripcion: (d.motivos || []).join("; "), posicion: d.posicion, numero_fuego: d.numero_fuego,
        leida_mecanico: false, leida_admin: false, leida_superadmin: false
      });
    }
    const mmVals = [d.mm_borde_izq, d.mm_centro, d.mm_borde_der].map(v => parseFloat(v)).filter(v => !isNaN(v));
    const promedioMM = mmVals.length ? Math.round((mmVals.reduce((a, b) => a + b, 0) / mmVals.length) * 100) / 100 : null;
    return {
      id: uuid(), posicion: d.posicion, numero_fuego: d.numero_fuego || null,
      milimetros: promedioMM, psi: d.psi ? parseInt(d.psi, 10) : null,
      mm_borde_izq: d.mm_borde_izq !== "" ? parseFloat(d.mm_borde_izq) : null,
      mm_centro: d.mm_centro !== "" ? parseFloat(d.mm_centro) : null,
      mm_borde_der: d.mm_borde_der !== "" ? parseFloat(d.mm_borde_der) : null,
      tipo_desgaste: d.tipo_desgaste || null, marca: d.marca || null, modelo: d.modelo || null,
      url_foto_desgaste_irregular: d.url_foto_desgaste_irregular || null,
      // Requerimiento: Checkpoint verificado en la Auditoria (misma pregunta
      // que ya existia solo en la HC) -- null cuando la posicion es interna
      // (Alargadera, no aplica Checkpoint ahi) para no confundirlo con un
      // "No" real.
      checkpoint: d.checkpoint != null ? !!d.checkpoint : null,
      // Bug 1: tipo real (direccional/traccional/eje_libre) para que, si este
      // numero de fuego no existia todavia, asegurarNeumatico lo grabe bien
      // en vez de dejarlo null. No va en auditoria_posiciones (esa tabla no
      // tiene columna tipo) -- solo lo lee asegurarNeumatico via `p` mas abajo.
      tipo: inferirTipoNeumatico(equipo, axleCfg, d.posicion)
    };
  });

  // Recomendaciones reales (se excluye el placeholder "Todo en orden").
  const realRecs = recsInfo.recs.filter(r => r.key);
  const recomendacionesJSON = realRecs.map(r => ({ id: r.id, key: r.key, texto: r.texto, done: !!(checklist.find(c => c.id === r.id) || {}).done }));
  const tareasExtraJSON = checklist.filter(c => c.extra).map(c => ({ texto: c.texto, done: c.done, origen: c.origen || null }));
  const totalTareas = realRecs.length;

  // Alerta amarilla por cada rotacion recomendada (desgaste desparejo entre
  // posiciones de un mismo eje/grupo). El mecanico la ve en su pantalla de Alertas.
  realRecs.filter(r => r.key.startsWith("rec_rotar_")).forEach(r => {
    alertasGeneradas.push({
      id: uuid(), cliente_id: clienteId, equipo_id: equipo.id_equipo, mecanico_id: user.id,
      tipo: "rotacion_recomendada", severidad: "amarillo", titulo: "Rotación recomendada",
      descripcion: r.texto, posicion: null, numero_fuego: null,
      leida_mecanico: false, leida_admin: false, leida_superadmin: false
    });
  });
  const recetaId = uuid();
  const cab = {
    id_auditoria: uuid(), equipo_id: equipo.id_equipo, bultero_id: user.id, cliente_id: clienteId,
    fecha: todayISO(), kilometraje: parseInt(km, 10) || equipo.kilometros, numero_auditoria,
    estado: auditoriaCompletada ? "completada" : "en_proceso",
    posiciones,
    receta: {
      id: recetaId, cliente_id: clienteId,
      rec_calibrar_psi: !!flags.rec_calibrar_psi, rec_cambiar_neumaticos: !!flags.rec_cambiar_neumaticos,
      rec_rotar_delanteros: !!flags.rec_rotar_delanteros, rec_rotar_traccionales: !!flags.rec_rotar_traccionales,
      rec_rotar_eje_libre: !!flags.rec_rotar_eje_libre, rec_rotar_semi_e1: !!flags.rec_rotar_semi_e1,
      rec_rotar_semi_e2: !!flags.rec_rotar_semi_e2, rec_rotar_semi_e3: !!flags.rec_rotar_semi_e3,
      // posiciones_alerta agrupa recomendaciones + discrepancias + tareas extra (spec).
      posiciones_alerta: {
        recomendaciones: recomendacionesJSON,
        discrepancias_neumaticos: discrepanciasNeumaticos || [],
        tareas_extra: tareasExtraJSON,
        tipos_incorrectos: tiposIncorrectos
      },
      total_tareas: totalTareas, tareas_cumplidas: 0, tareas_pendientes: totalTareas,
      seguio_receta: pct === 100, pct_receta_seguida: pct,
      tareas_extra: tareasExtraJSON,
      discrepancias_neumaticos: discrepanciasNeumaticos || [],
      // Fix 2: sin recomendaciones del sistema, no hay nada que el mecanico
      // tenga que "completar" despues. Ojo: si igual sigue a la hoja de
      // cambio (recetaEstado='en_proceso'), NO se pisa ese estado — sigue
      // en_proceso hasta que la HC se retome/termine (fetchRecetaEnProcesoHoy/
      // fetchCambioActivoHoy de Fix 1 dependen de ese estado para poder
      // retomar la sesion activa si el mecanico recarga la pagina).
      estado: (totalTareas === 0 && recetaEstado !== "en_proceso") ? "completado" : (recetaEstado || "pendiente"),
      observaciones_mecanico: null
    }
  };

  // Una alerta por cada discrepancia de neumatico detectada (informativa para
  // el mecanico, pendiente de aprobacion del administrador), y una fila en
  // discrepancias_inventario (origen='auditoria') para que el Admin la vea
  // en Jornada > Movimientos del día > Discrepancias.
  const discrepanciasParaAdmin = [];
  (discrepanciasNeumaticos || []).forEach(dn => {
    alertasGeneradas.push({
      id: uuid(), cliente_id: clienteId, equipo_id: equipo.id_equipo, mecanico_id: user.id,
      tipo: "neumatico_no_registrado", severidad: "rojo",
      titulo: `Neumático no coincide en P${dn.posicion}`,
      descripcion: `${CAMPO_LABELS[dn.campo] || dn.campo}: sistema ${dn.valor_sistema == null ? "sin registro" : dn.valor_sistema} · encontrado ${dn.valor_mecanico}`,
      posicion: dn.posicion, numero_fuego: dn.valor_mecanico,
      leida_mecanico: true, leida_admin: false, leida_superadmin: false
    });
    discrepanciasParaAdmin.push({
      id: uuid(), cliente_id: clienteId, mecanico_id: user.id, equipo_id: equipo.id_equipo, fecha: todayISO(),
      origen: "auditoria", tipo_item: "neumatico", item_detalle: CAMPO_LABELS[dn.campo] || dn.campo, tipo_discrepancia: dn.campo,
      posicion: dn.posicion, valor_sistema: dn.valor_sistema == null ? null : String(dn.valor_sistema), valor_fisico: String(dn.valor_mecanico),
      resuelta: false
    });
  });

  pushQueue({ id: uuid(), tipo: "auditoria", clienteId, ts: Date.now(), data: cab });
  alertasGeneradas.forEach(a => pushQueue({ id: uuid(), tipo: "alerta", clienteId, ts: Date.now(), data: a }));
  discrepanciasParaAdmin.forEach(d => pushQueue({ id: uuid(), tipo: "discrepancia_auditoria", clienteId, ts: Date.now(), data: d }));
  // Bug reportado: syncQueue() se llamaba sin await -- la auditoria quedaba
  // en la cola local, todavia sin llegar a `auditorias`/`neumaticos` en el
  // servidor, mientras el resto del flujo ya seguia adelante. Si el mecanico
  // salia de la Hoja de Cambio y volvia a entrar (o volvia a auditar el
  // mismo equipo) antes de que la cola terminara de sincronizar, las
  // consultas fresh a la base (verificarValidezAuditoria, construirPosData-
  // DesdeEquipo) todavia no veian esta auditoria y traian la ANTERIOR. Se
  // espera la sincronizacion antes de devolver el control (si esta offline,
  // syncQueue ya resuelve al toque sin bloquear).
  await syncQueue();
  return { alertas: alertasGeneradas.length, recetaId, auditoriaId: cab.id_auditoria };
}

async function buscarInstructivoPendiente(equipoId) {
  // Instructivo de una auditoria previa que sigue pendiente o parcial.
  const { data, error } = await sb.from("auditorias_receta")
    .select("id,auditoria_id,estado,total_tareas,tareas_cumplidas,tareas_pendientes,posiciones_alerta,tareas_extra,auditorias!inner(equipo_id,fecha)")
    .eq("auditorias.equipo_id", equipoId).in("estado", ["pendiente", "parcial"]);
  if (error) throw error;
  if (!data || !data.length) return null;
  data.sort((a, b) => ((b.auditorias && b.auditorias.fecha) || "").localeCompare((a.auditorias && a.auditorias.fecha) || ""));
  return data[0];
}

// Reconstruye el posData de la hoja de cambio a partir de la ULTIMA
// AUDITORIA del equipo (item 8: "Continuar hoja de cambio" no debe arrancar
// con el mapa vacio). cfg/axleCfg/equipo son opcionales: si se pasan, se
// recalcula el color (status) de cada posicion con evaluarPosicion en vez de
// dejarlo fijo en "ok" (gris) sin importar si el ultimo valor conocido esta
// realmente fuera de rango.
// Los S/N de la ultima auditoria, aplicando lo que se les hizo despues: si
// salieron o se monto otro en su posicion ya no se muestran, si se rotaron se
// muestran en la posicion nueva, y la ultima regulacion de PSI pisa la lectura.
async function completarSinNumero(equipoId, map) {
  const { data: auds, error } = await sb.from("auditorias").select("id_auditoria,creado_en")
    .eq("equipo_id", equipoId).order("fecha", { ascending: false }).order("creado_en", { ascending: false }).limit(1);
  if (error) throw error;
  if (!auds || !auds.length) return;
  const aud = auds[0];
  const { data: posiciones, error: ePos } = await sb.from("auditoria_posiciones").select("posicion,numero_fuego,marca,modelo,psi,milimetros,tipo_desgaste").eq("auditoria_id", aud.id_auditoria);
  if (ePos) throw ePos;
  const sinNumero = {};
  (posiciones || []).forEach(p => {
    if (p.posicion == null || p.numero_fuego) return;
    sinNumero[p.posicion] = { posicion: p.posicion, numero_fuego: "", marca: p.marca, modelo: p.modelo, medida: null, psi: p.psi, status: "ok", minMM: p.milimetros, tipo_desgaste: p.tipo_desgaste, alargadera: false, checkpoint: false };
  });
  if (!Object.keys(sinNumero).length) return;
  const { data: cambios, error: eCam } = await sb.from("cambios_neumaticos").select("id_cambio").eq("equipo_id", equipoId);
  if (eCam) throw eCam;
  if (cambios && cambios.length) {
    const { data: movs, error: eMov } = await sb.from("cambio_detalle").select("cambio_id,tipo,posicion,numero_fuego,motivo_salida,creado_en")
      .in("cambio_id", cambios.map(c => c.id_cambio)).gte("creado_en", aud.creado_en).order("creado_en", { ascending: true });
    if (eMov) throw eMov;
    // Las filas de una misma rotacion se insertan juntas (mismo creado_en).
    const grupos = new Map();
    (movs || []).forEach(m => {
      const k = m.cambio_id + "|" + m.creado_en;
      if (!grupos.has(k)) grupos.set(k, []);
      grupos.get(k).push(m);
    });
    grupos.forEach(filas => {
      const antes = { ...sinNumero };
      filas.forEach(m => { delete sinNumero[m.posicion]; });
      filas.filter(m => m.motivo_salida === "rotacion" && m.tipo === "entra" && !m.numero_fuego).forEach(m => {
        const origen = filas.find(f => f.tipo === "sale" && !f.numero_fuego && f.posicion !== m.posicion);
        if (origen && antes[origen.posicion]) sinNumero[m.posicion] = { ...antes[origen.posicion], posicion: m.posicion };
      });
    });
  }
  const { data: regs, error: eReg } = await sb.from("intervenciones").select("posicion,numero_fuego,psi_nuevo,creado_en")
    .eq("equipo_id", equipoId).eq("tipo", "regulacion_psi").gte("creado_en", aud.creado_en).order("creado_en", { ascending: true });
  if (eReg) throw eReg;
  (regs || []).forEach(r => { if (!r.numero_fuego && r.psi_nuevo != null && sinNumero[r.posicion]) sinNumero[r.posicion].psi = r.psi_nuevo; });
  Object.entries(sinNumero).forEach(([pos, d]) => { if (!map[pos]) map[pos] = d; });
}
async function construirPosDataDesdeEquipo(equipoId, cfg, axleCfg, equipo) {
  // bodega debe ser BODEGA_ESTADOS.EN_EQUIPO para un neumatico realmente
  // montado (asi lo dejan montarNeumatico/actualizarNeumaticoEntra). Filtrar
  // por esto evita que una fila vieja con equipo_actual sin limpiar (dato
  // sucio, bodega='transito' pero todavia apuntando a este equipo) le gane a
  // la fila real en el mapa.
  // Bug encontrado en vivo: si por dato sucio DOS filas de neumaticos
  // reclaman la MISMA posicion_actual (ej. una discrepancia vieja que quedo
  // a medio resolver), la query no tenia ningun order() -- el orden que
  // devuelve Postgres sin ORDER BY no esta garantizado, asi que el mapa
  // podia terminar mostrando cualquiera de las dos de forma inconsistente
  // entre una carga y la siguiente. Se ordena por creado_en ascendente para
  // que, si hay conflicto, gane siempre la fila MAS RECIENTE (el forEach de
  // abajo pisa map[posicion] en orden, la ultima en escribir gana).
  const { data, error } = await sb.from("neumaticos").select("*").eq("equipo_actual", equipoId).eq("activo", true).eq("bodega", BODEGA_ESTADOS.EN_EQUIPO).order("creado_en", { ascending: true });
  if (error || !data) return {};
  const map = {};
  data.forEach(n => {
    if (!n.posicion_actual) return;
    // Objetivo 3: psi_actual/milimetros de `neumaticos` son la fuente mas
    // fresca (actualizarNeumaticoEntra/regulacion PSI los escriben en vivo) --
    // ganan sobre cualquier fallback de auditoria/cambio_detalle de mas abajo.
    map[n.posicion_actual] = { posicion: n.posicion_actual, numero_fuego: n.numero_fuego, marca: n.marca, modelo: n.modelo, medida: n.medida, psi: n.psi_actual != null ? n.psi_actual : null, status: "ok", minMM: n.milimetros != null ? n.milimetros : null, tipo_desgaste: null, alargadera: !!n.alargadera, checkpoint: !!n.checkpoint };
  });
  // Requerimiento: un neumatico con discrepancia de N° de fuego sin aprobar
  // todavia no tiene posicion_actual asignada (la reasignacion requiere
  // aprobacion del Admin, ver resolverDiscrepanciaAuditoria) -- antes esa
  // posicion quedaba directamente en blanco ("Sin neumático"), como si no
  // hubiera nada montado ahi. Ahora se completa igual con lo que encontro el
  // mecanico en la ultima auditoria, marcado con el candado 🔒
  // (pendienteAprobacion), para que se pueda seguir trabajando esa posicion
  // sin esperar a que el Admin la resuelva.
  try {
    const { data: discs } = await sb.from("discrepancias_inventario").select("posicion,valor_fisico")
      .eq("equipo_id", equipoId).eq("resuelta", false).eq("tipo_discrepancia", "numero_fuego");
    const pendientesSinMap = (discs || []).filter(d => d.posicion != null && !map[d.posicion]);
    if (pendientesSinMap.length) {
      const { data: auds } = await sb.from("auditorias").select("id_auditoria")
        .eq("equipo_id", equipoId).order("fecha", { ascending: false }).order("creado_en", { ascending: false }).limit(1);
      let porPosicion = {};
      if (auds && auds.length) {
        const { data: aposiciones } = await sb.from("auditoria_posiciones").select("posicion,numero_fuego,marca,modelo,psi,milimetros,tipo_desgaste")
          .eq("auditoria_id", auds[0].id_auditoria).in("posicion", pendientesSinMap.map(d => d.posicion));
        (aposiciones || []).forEach(p => { porPosicion[p.posicion] = p; });
      }
      pendientesSinMap.forEach(d => {
        const ap = porPosicion[d.posicion];
        map[d.posicion] = {
          posicion: d.posicion, numero_fuego: (ap && ap.numero_fuego) || d.valor_fisico,
          marca: (ap && ap.marca) || null, modelo: (ap && ap.modelo) || null, medida: null,
          psi: (ap && ap.psi) != null ? ap.psi : null, status: "ok",
          minMM: (ap && ap.milimetros) != null ? ap.milimetros : null,
          tipo_desgaste: (ap && ap.tipo_desgaste) || null, alargadera: false, checkpoint: false,
          pendienteAprobacion: true
        };
      });
    }
  } catch (e) { console.error("No se pudieron cargar los neumaticos con discrepancia pendiente", e); }
  // Completar los huecos (psi/mm todavia null) con los ultimos valores
  // conocidos de la auditoria mas reciente.
  try {
    const { data: ultimaAud } = await sb.from("auditorias").select("id_auditoria")
      .eq("equipo_id", equipoId).order("fecha", { ascending: false }).order("creado_en", { ascending: false }).limit(1);
    if (ultimaAud && ultimaAud.length) {
      const numerosFuego = Object.values(map).map(n => n.numero_fuego).filter(Boolean);
      const { data: posAud } = await sb.from("auditoria_posiciones").select("numero_fuego,milimetros,psi,tipo_desgaste")
        .eq("auditoria_id", ultimaAud[0].id_auditoria).in("numero_fuego", numerosFuego);
      if (posAud) {
        const porFuego = {};
        posAud.forEach(p => { porFuego[p.numero_fuego] = p; });
        Object.values(map).forEach(d => {
          const ult = porFuego[d.numero_fuego];
          if (!ult) return;
          if (d.psi == null && ult.psi != null) d.psi = ult.psi;
          if (d.minMM == null && ult.milimetros != null) d.minMM = ult.milimetros;
          if (ult.tipo_desgaste) d.tipo_desgaste = ult.tipo_desgaste;
        });
      }
    }
  } catch (e) { console.error("No se pudieron cargar los últimos valores de auditoría", e); }
  // Ultimo fallback: si un neumatico se monto durante la HC actual (todavia
  // sin auditoria propia) y por lo que sea psi_actual/milimetros seguian sin
  // valor, tomar el ultimo cambio_detalle (tipo='entra') de ese fuego -- ahi
  // quedo lo que el mecanico tipeo al montarlo.
  const faltantes = Object.values(map).filter(d => (d.psi == null || d.minMM == null) && d.numero_fuego);
  if (faltantes.length) {
    try {
      const { data: ultimosEntra } = await sb.from("cambio_detalle").select("numero_fuego,psi,milimetros,creado_en")
        .in("numero_fuego", faltantes.map(d => d.numero_fuego)).eq("tipo", "entra").order("creado_en", { ascending: false });
      const porFuego = {};
      (ultimosEntra || []).forEach(r => { if (!porFuego[r.numero_fuego]) porFuego[r.numero_fuego] = r; }); // el primero que aparece es el mas reciente
      faltantes.forEach(d => {
        const ult = porFuego[d.numero_fuego];
        if (!ult) return;
        if (d.psi == null && ult.psi != null) d.psi = ult.psi;
        if (d.minMM == null && ult.milimetros != null) d.minMM = ult.milimetros;
      });
    } catch (e) { console.error("No se pudo completar psi/mm desde cambio_detalle", e); }
  }
  // Neumaticos sin N° de fuego (S/N): no tienen fila en `neumaticos`, asi que
  // se toman de la ultima auditoria para que la posicion no figure vacia.
  try { await completarSinNumero(equipoId, map); }
  catch (e) { console.error("No se pudieron cargar los neumaticos sin número de fuego", e); }
  if (cfg && axleCfg && equipo) {
    Object.entries(map).forEach(([pos, d]) => {
      const ev = evaluarPosicion(axleCfg, cfg, parseInt(pos, 10), equipo.tipo, { psi: d.psi, mm_borde_izq: d.minMM, mm_centro: d.minMM, mm_borde_der: d.minMM });
      d.status = ev.status;
    });
  }
  return map;
}

/* =====================================================================
   ARBOL DE DECISION DEL MECANICO (al loguear)
===================================================================== */
function horasDesdeHoraCierre(fecha, horaCierre) {
  if (!horaCierre) return Infinity;
  const then = new Date(fecha + "T" + horaCierre);
  return (Date.now() - then.getTime()) / 3600000;
}
async function evaluarEstadoMecanico(user) {
  const hoy = todayISO();
  const { data: pendientes } = await sb.from("cierre_dia").select("*")
    .eq("mecanico_id", user.id).lt("fecha", hoy).eq("cerrado", false)
    .order("fecha", { ascending: false }).limit(1);
  if (pendientes && pendientes.length) return { estado: "jornada_pendiente", jornada: pendientes[0] };

  // Turno mas reciente de HOY (cerrado o no). El Admin puede desbloquear
  // creando un turno nuevo (cerrado=false, creado_en=ahora) sin poder
  // borrar el anterior, asi que "el turno de hoy" siempre es el ultimo
  // por creado_en, no simplemente "el cerrado".
  const { data: turnosHoy } = await sb.from("cierre_dia").select("*")
    .eq("mecanico_id", user.id).eq("fecha", hoy)
    .order("creado_en", { ascending: false }).limit(1);
  const turnoActual = turnosHoy && turnosHoy[0];

  if (turnoActual && turnoActual.cerrado) {
    if (horasDesdeHoraCierre(hoy, turnoActual.hora_cierre) < 8) return { estado: "jornada_cerrada_hoy" };
  }

  const { data: checks } = await sb.from("check_diario").select("*")
    .eq("bultero_id", user.id).eq("fecha", hoy).eq("completado", true)
    .order("creado_en", { ascending: false }).limit(1);
  // El check diario solo cuenta si es del turno ACTUAL: si el Admin abrio un
  // turno nuevo despues de ese check (ej. tras un desbloqueo), hay que volver
  // a pedirlo.
  const checkValido = checks && checks.length && (!turnoActual || !turnoActual.creado_en || checks[0].creado_en >= turnoActual.creado_en);
  if (checkValido) return { estado: "menu_principal", clienteId: checks[0].empresa_id || checks[0].cliente_id };
  return { estado: "bienvenida" };
}
/* =====================================================================
   RESUMEN Y CIERRE DE JORNADA (compartido entre el cierre normal del dia
   y el cierre de una jornada anterior olvidada)
===================================================================== */
async function construirResumenJornada(mecanicoId, clienteId, fecha) {
  // Bug real encontrado en vivo: un mecanico puede tener MAS DE UN cierre_dia
  // para la misma fecha (ej. el Admin lo desbloquea creando un turno nuevo,
  // sin borrar el anterior -- mismo criterio que evaluarEstadoMecanico usa
  // para "el turno de hoy"). .maybeSingle() tira error 406 apenas hay 2+
  // filas, y ese error se ignoraba en silencio -- cierreActual quedaba
  // undefined, cierreId null, y cerrarJornadaConResumen terminaba INSERTANDO
  // un cierre_dia nuevo (que si quedaba cerrado) en vez de actualizar el que
  // realmente estaba pendiente -- ese seguia cerrado=false para siempre, sin
  // ningun error visible, dejando al mecanico trabado. Se toma el MAS
  // RECIENTE por creado_en, igual que evaluarEstadoMecanico.
  const [{ data: auditorias }, { data: cambios }, { data: intervenciones }, { data: cierresDelDia }] = await Promise.all([
    sb.from("auditorias").select("id_auditoria,equipo_id,creado_en,numero_auditoria").eq("bultero_id", mecanicoId).eq("fecha", fecha),
    sb.from("cambios_neumaticos").select("id_cambio,equipo_id,creado_en,numero_cambio").eq("bultero_id", mecanicoId).eq("fecha", fecha),
    sb.from("intervenciones").select("id,tipo,equipo_id,creado_en").eq("mecanico_id", mecanicoId).eq("fecha", fecha),
    sb.from("cierre_dia").select("id,hora_inicio").eq("mecanico_id", mecanicoId).eq("fecha", fecha).order("creado_en", { ascending: false }).limit(1)
  ]);
  const cierreActual = cierresDelDia && cierresDelDia[0];
  const auds = auditorias || [], cams = cambios || [], intervs = intervenciones || [];

  const equipoIds = [...new Set([...auds.map(a => a.equipo_id), ...cams.map(c => c.equipo_id)])].filter(Boolean);
  const equiposMap = {};
  if (equipoIds.length) {
    const { data: eqs } = await sb.from("equipos").select("id_equipo,patente,numero_interno").in("id_equipo", equipoIds);
    (eqs || []).forEach(e => { equiposMap[e.id_equipo] = e.numero_interno ? `${e.numero_interno} · ${e.patente}` : e.patente; });
  }

  const regulaciones_psi = intervs.filter(i => i.tipo === "regulacion_psi").length;
  const retorqueos = intervs.filter(i => i.tipo === "retorqueo").length;
  const reparaciones = intervs.filter(i => i.tipo === "reparacion").length;

  // Rotaciones: cambio_detalle tipo='sale' sin motivo_salida (las salidas por
  // transito/reparacion/retiro siempre tienen motivo_salida; solo las rotaciones no).
  let rotaciones = 0;
  const cambioIds = cams.map(c => c.id_cambio);
  if (cambioIds.length) {
    const { data: cd } = await sb.from("cambio_detalle").select("id").in("cambio_id", cambioIds).eq("tipo", "sale").is("motivo_salida", null);
    rotaciones = (cd || []).length;
  }

  // pct_receta_promedio + estado de instructivo por equipo, via auditorias_receta del dia.
  let pct_receta_promedio = null;
  const auditoriaIds = auds.map(a => a.id_auditoria);
  let instructivos = [];
  if (auditoriaIds.length) {
    const { data: recetas } = await sb.from("auditorias_receta").select("auditoria_id,estado,pct_receta_seguida").in("auditoria_id", auditoriaIds);
    const vals = (recetas || []).map(r => r.pct_receta_seguida).filter(v => v != null);
    if (vals.length) pct_receta_promedio = Math.round(vals.reduce((a, b) => a + b, 0) / vals.length);
    instructivos = (recetas || []).map(r => {
      const a = auds.find(x => x.id_auditoria === r.auditoria_id);
      return { equipo: (a && equiposMap[a.equipo_id]) || "-", estado: r.estado, pct: r.pct_receta_seguida };
    });
  }

  const inventarioStock = await getInventarioNeumaticos(clienteId);
  const stock_nuevo = inventarioStock.nuevo || 0, stock_transito = inventarioStock.transito || 0,
    stock_recauchado = inventarioStock.recauchado || 0, stock_nfu = inventarioStock.nfu || 0;

  const conteos = { auditorias_realizadas: auds.length, cambios_realizados: cams.length, regulaciones_psi, retorqueos, rotaciones, reparaciones, pct_receta_promedio };
  const stock = { stock_nuevo, stock_transito, stock_recauchado, stock_nfu };
  const detalle = {
    hora_inicio: cierreActual ? cierreActual.hora_inicio : null,
    auditorias: auds.map(a => ({ equipo: equiposMap[a.equipo_id] || "-", numero: a.numero_auditoria, hora: (a.creado_en || "").slice(11, 19) })),
    cambios: cams.map(c => ({ equipo: equiposMap[c.equipo_id] || "-", numero: c.numero_cambio, hora: (c.creado_en || "").slice(11, 19) })),
    instructivos,
    intervenciones: { regulaciones_psi, retorqueos, reparaciones, rotaciones },
    stock
  };
  return { conteos, stock, detalle, cierreId: cierreActual ? cierreActual.id : null };
}

/* =====================================================================
   OBJETIVO 1: HOJAS DE CAMBIO ABANDONADAS (hora_salida IS NULL hace +8hs, o
   el mecanico cierra la jornada con una HC todavia abierta). cambios_neumaticos
   no tiene columna de estado -- "cerrarla" es setear hora_salida (con una
   observacion que dice que fue automatico) y bajar el instructivo asociado
   (auditorias_receta, que SI tiene estado) de 'en_proceso' a 'parcial', para
   que el Admin vea claramente que tareas quedaron sin hacer.
===================================================================== */
async function cerrarCambioAbandonado(cambio, motivo) {
  const { error: e1 } = await sb.from("cambios_neumaticos")
    .update({ hora_salida: nowHM(), observaciones: motivo }).eq("id_cambio", cambio.id_cambio).is("hora_salida", null);
  if (e1) throw e1;
  const { data: auds } = await sb.from("auditorias").select("id_auditoria")
    .eq("equipo_id", cambio.equipo_id).eq("bultero_id", cambio.bultero_id).eq("fecha", cambio.fecha);
  const audIds = (auds || []).map(a => a.id_auditoria);
  if (audIds.length) {
    await sb.from("auditorias_receta").update({ estado: "parcial" }).in("auditoria_id", audIds).eq("estado", "en_proceso");
  }
}
// Mismo patron "mejor esfuerzo" que verificarEscaladas: sin cron server-side,
// corre en un setInterval mientras un Admin/SuperAdmin tiene la app abierta.
async function verificarCambiosAbandonados(clienteId) {
  let qEq = sb.from("equipos").select("id_equipo");
  qEq = filtroCliente(qEq, clienteId);
  const { data: equipos } = await qEq;
  const equipoIds = (equipos || []).map(e => e.id_equipo);
  if (!equipoIds.length) return 0;
  const { data: cambios, error } = await sb.from("cambios_neumaticos")
    .select("id_cambio,equipo_id,bultero_id,fecha,creado_en").is("hora_salida", null).in("equipo_id", equipoIds);
  if (error) throw error;
  const ahora = Date.now();
  let cerrados = 0;
  for (const c of (cambios || [])) {
    const horas = (ahora - new Date(c.creado_en).getTime()) / 3600000;
    if (horas <= 8) continue;
    try { await cerrarCambioAbandonado(c, "Cerrada automáticamente: sin actividad por más de 8hs"); cerrados++; }
    catch (e) { console.error("No se pudo cerrar la HC abandonada", c.id_cambio, e); }
  }
  return cerrados;
}

// Requerimiento: "Observaciones Generales de la Jornada" -- texto libre del
// cierre (distinto de los comentarios por item de discrepancia), se guarda en
// cierre_dia.observaciones (columna ya existente en la tabla, sin uso hasta
// ahora -- ver CierreDelDia en mecanico.html).
// cierreIdConocido (opcional): cuando quien llama YA sabe exactamente que
// fila cerrar (ej. index.html/MecanicoGate conoce state.jornada.id de una
// jornada anterior pendiente), se usa esa en vez de dejar que
// construirResumenJornada la adivine por fecha. Necesario porque un
// mecanico puede tener MAS DE UN cierre_dia sin cerrar en la misma fecha
// (ej. dos turnos abandonados sin cerrar ninguno) -- "el mas reciente" no
// alcanza para saber cual de los dos hay que cerrar en ese caso.
async function cerrarJornadaConResumen({ user, clienteId, fecha, horaCierre, motivoSinCierre, observacionGeneral, cierreIdConocido }) {
  const resumen = await construirResumenJornada(user.id, clienteId, fecha);
  const { conteos, stock, detalle } = resumen;
  const cierreId = cierreIdConocido || resumen.cierreId;
  // Objetivo 1: si el mecanico cierra la jornada con una HC todavia abierta
  // (hora_salida null), cerrarla sola en vez de dejarla "en_proceso" para
  // siempre -- el cierre de jornada ES la senal explicita de que se dejo de
  // trabajar, no hace falta esperar las 8hs del chequeo periodico.
  try {
    const { data: abiertos } = await sb.from("cambios_neumaticos")
      .select("id_cambio,equipo_id,bultero_id,fecha,creado_en").eq("bultero_id", user.id).eq("fecha", fecha).is("hora_salida", null);
    for (const c of (abiertos || [])) await cerrarCambioAbandonado(c, "Cerrada automáticamente: cierre de jornada");
  } catch (e) { console.error("No se pudieron cerrar las hojas de cambio abiertas al cerrar jornada", e); }
  const update = { cerrado: true, hora_cierre: horaCierre, motivo_sin_cierre: motivoSinCierre || null, observaciones: (observacionGeneral && observacionGeneral.trim()) || null, ...conteos, ...stock };
  // Bug reportado: si este write fallaba (RLS, constraint, lo que sea) sin
  // tirar excepcion -- el codigo no chequeaba `error` -- la funcion seguia
  // como si hubiera cerrado bien, pero cierre_dia.cerrado seguia en false.
  // El mecanico volvia a caer en la MISMA pantalla de "jornada sin cerrar"
  // en el proximo intento, en un loop sin salida y sin ningun mensaje de
  // error. Ahora se chequea y se relanza para que quien llama se entere.
  if (cierreId) {
    const { error: eUpd } = await sb.from("cierre_dia").update(update).eq("id", cierreId);
    if (eUpd) throw eUpd;
  } else {
    const { error: eIns } = await sb.from("cierre_dia").insert({ id: uuid(), cliente_id: clienteId, mecanico_id: user.id, fecha, hora_inicio: null, ...update });
    if (eIns) throw eIns;
  }
  await insertAlerta({
    id: uuid(), cliente_id: clienteId, equipo_id: null, mecanico_id: user.id,
    tipo: "cierre_dia", severidad: "info",
    titulo: `Cierre de jornada — ${user.nombre} — ${fecha}`,
    descripcion: JSON.stringify({ hora_inicio: detalle.hora_inicio, hora_cierre: horaCierre, ...detalle }),
    leida_mecanico: true, leida_admin: false, leida_superadmin: false
  });
  return { conteos, stock, detalle };
}

async function resumenJornada(mecanicoId, fecha) {
  const [{ data: aud }, { data: cam }, { data: interv }] = await Promise.all([
    sb.from("auditorias").select("id_auditoria").eq("bultero_id", mecanicoId).eq("fecha", fecha),
    sb.from("cambios_neumaticos").select("id_cambio").eq("bultero_id", mecanicoId).eq("fecha", fecha),
    sb.from("intervenciones").select("id").eq("mecanico_id", mecanicoId).eq("fecha", fecha)
  ]);
  return { auditorias: (aud || []).length, cambios: (cam || []).length, intervenciones: (interv || []).length };
}
async function ultimaActividadDelDia(mecanicoId, fecha) {
  const tablas = [
    { t: "auditorias", campo: "bultero_id" },
    { t: "cambios_neumaticos", campo: "bultero_id" },
    { t: "intervenciones", campo: "mecanico_id" },
    { t: "check_diario", campo: "bultero_id" }
  ];
  let ultima = null;
  for (const { t, campo } of tablas) {
    const { data } = await sb.from(t).select("creado_en").eq(campo, mecanicoId).eq("fecha", fecha).order("creado_en", { ascending: false }).limit(1);
    if (data && data[0] && data[0].creado_en) {
      const ts = new Date(data[0].creado_en);
      if (!ultima || ts > ultima) ultima = ts;
    }
  }
  return ultima;
}

/* =====================================================================
   NUMERACION
===================================================================== */
async function siguienteNumeroAuditoria(clienteId, cfg) {
  // Bug reportado (PXFC67, 26/11): con mala senal esta consulta fallaba y la
  // numeracion volvia a empezar en 1 (salian dos "#1" en ELB, que ya iba en
  // #48). Ahora se recuerda en el dispositivo el ultimo numero asignado por
  // empresa y, si no hay red, se sigue desde ahi.
  const claveUlt = "mosa_ult_num_auditoria_" + clienteId;
  let ultLocal = null;
  try { ultLocal = parseInt(localStorage.getItem(claveUlt), 10); if (isNaN(ultLocal)) ultLocal = null; } catch (e) {}
  const recordar = (n) => { try { localStorage.setItem(claveUlt, String(n)); } catch (e) {} return String(n); };
  let data = null, error = null;
  try { ({ data, error } = await sb.from("auditorias").select("numero_auditoria").eq("cliente_id", clienteId)); }
  catch (e) { error = e; }
  const inicio = parseInt(cfg.numero_auditoria_inicio || 1, 10);
  if (error || !data) {
    // Sin red: el ultimo numero local ya incluye los que estan en la cola.
    return recordar(ultLocal !== null ? ultLocal + 1 : inicio);
  }
  let maxExistente = null;
  data.forEach(r => {
    const n = parseInt(r.numero_auditoria, 10);
    if (!isNaN(n) && (maxExistente === null || n > maxExistente)) maxExistente = n;
  });
  const base = maxExistente === null ? inicio : maxExistente + 1;
  const pendientes = getQueue().filter(q => q.clienteId === clienteId && q.tipo === "auditoria").length;
  return recordar(base + pendientes);
}
async function siguienteNumeroCambio(clienteId, cfg) {
  const { data, error } = await sb.from("cambios_neumaticos").select("numero_cambio").order("numero_cambio", { ascending: false }).limit(1);
  let base = parseInt(cfg.numero_cambio_inicio || 1, 10);
  if (!error && data && data[0] && !isNaN(parseInt(data[0].numero_cambio, 10))) base = Math.max(base, parseInt(data[0].numero_cambio, 10) + 1);
  const pendientes = getQueue().filter(q => q.clienteId === clienteId && (q.tipo === "cambio" || q.tipo === "cambio_header")).length;
  return String(base + pendientes);
}
// Numeros de fuego que ya estan en cola local (auditoria/cambio aun sin
// sincronizar) para no repetir un correlativo mientras se sigue offline.
function numerosFuegoEnCola(clienteId) {
  const nums = [];
  const considerar = (v) => { if (v != null && /^\d+$/.test(String(v))) nums.push(parseInt(v, 10)); };
  getQueue().filter(q => q.clienteId === clienteId).forEach(q => {
    if (q.tipo === "auditoria" && q.data && Array.isArray(q.data.posiciones)) q.data.posiciones.forEach(p => considerar(p.numero_fuego));
    if (q.tipo === "cambio" && q.data) {
      (q.data.entra || []).forEach(e => considerar(e.numero_fuego));
      (q.data.sale || []).forEach(s => considerar(s.numero_fuego));
    }
    if (q.tipo === "cambio_item" && q.data && q.data.item && (q.data.kind === "entra" || q.data.kind === "sale")) considerar(q.data.item.numero_fuego);
  });
  return nums;
}
// Correlativo secuencial de numero_fuego para clientes que NO usan la formula
// de La Portada (config_cliente.numero_fuego_inicio, editable desde
// Admin > Configuracion). Arranca en el numero inicial configurado y sigue
// desde el maximo ya usado (en la base o en la cola offline pendiente).
async function siguienteNumeroFuego(clienteId, cfg) {
  const inicio = parseInt(cfg.numero_fuego_inicio || 1, 10);
  const { data, error } = await sb.from("neumaticos").select("numero_fuego").eq("cliente_id", clienteId);
  let maxExistente = null;
  if (!error && data) {
    data.forEach(r => {
      if (r.numero_fuego && /^\d+$/.test(r.numero_fuego)) {
        const n = parseInt(r.numero_fuego, 10);
        if (maxExistente === null || n > maxExistente) maxExistente = n;
      }
    });
  }
  numerosFuegoEnCola(clienteId).forEach(n => { if (maxExistente === null || n > maxExistente) maxExistente = n; });
  return String(maxExistente === null ? inicio : Math.max(inicio, maxExistente + 1));
}
// Fix 1: punto unico de decision de formula. NO se puede decidir leyendo
// cfg.formula_marca_fuego directo -- ese valor cae a DEFAULT_CFG
// ("interno+semana+anio+posicion") para CUALQUIER cliente sin fila propia
// en config_cliente, y confirmado contra la base real BYS *tambien* tiene
// guardado ese mismo string en config_cliente (clave formula_marca_fuego)
// aunque usa correlativo -- leerlo directo le daria a BYS la formula de La
// Portada. Se sigue decidiendo por clienteId (unica fuente confiable hoy);
// si en el futuro se agrega una UI para que cada empresa elija su formula,
// hay que migrar los valores reales de config_cliente primero.
async function generarNumeroFuegoSugerido(clienteId, cfg, numeroInterno, posicion, fecha) {
  if (clienteId === CLIENTE_ID_DEFAULT) return generarFuegoLaPortada(numeroInterno, posicion, fecha);
  return siguienteNumeroFuego(clienteId, cfg);
}

/* =====================================================================
   SOLICITUD DE DESBLOQUEO (lado mecanico)
   El mecanico, viendo la pantalla "Ya cerraste tu jornada de hoy", puede
   pedirle al Admin que lo desbloquee (por si cerro por error o necesita
   cambiar de empresa). Genera una alerta que el Admin ve en su dashboard.
===================================================================== */
async function solicitarDesbloqueo(user) {
  await insertAlerta({
    id: uuid(), cliente_id: user.cliente_id, equipo_id: null, mecanico_id: user.id,
    tipo: "solicitud_desbloqueo", severidad: "info",
    titulo: `${user.nombre} solicita desbloqueo de jornada`,
    descripcion: "El mecánico cerró su jornada y solicita poder iniciar una nueva o cambiar de empresa.",
    leida_mecanico: true, leida_admin: false, leida_superadmin: false
  });
}
async function buscarDesbloqueoAprobado(mecanicoId) {
  const { data } = await sb.from("alertas").select("*")
    .eq("mecanico_id", mecanicoId).eq("tipo", "desbloqueo_aprobado").eq("leida_mecanico", false)
    .order("creado_en", { ascending: false }).limit(1);
  return (data && data[0]) || null;
}
async function marcarAlertaLeidaMecanico(id) {
  await sb.from("alertas").update({ leida_mecanico: true }).eq("id", id);
}

/* =====================================================================
   NIVELES DE ALERTA (3 niveles visuales) + estado de resolucion en vivo.
   Transiciones: nueva -> vista -> en_proceso -> resuelta. Cada paso solo
   avanza desde el estado esperado (los .eq("estado", ...) evitan pisar una
   fila que ya haya avanzado más, p.ej. si dos admins tocan la misma alerta).
===================================================================== */
const NIVELES_ALERTA = {
  rojo: {
    nivel: 1, label: "Urgentes",
    tipos: ["psi_bajo", "psi_alto", "mm_critico", "mm_bajo", "neumatico_no_registrado", "discrepancia_inventario", "tipo_neumatico_incorrecto"]
  },
  amarillo: {
    nivel: 2, label: "Revisión",
    tipos: ["baja_prematura", "stock_minimo", "marca_modelo_no_registrado", "km_repetidos", "horas_extras", "solicitud_desbloqueo"]
  },
  info: {
    nivel: 3, label: "Informativas",
    tipos: ["cierre_dia", "rotacion_recomendada", "desbloqueo_aprobado", "discrepancia_resuelta", "herramienta_nueva", "hito_operativo"]
  }
};
// escalada_sin_resolver/recordatorio_admin no entran en ningun nivel fijo de
// negocio (son alertas del propio sistema de escalada) - se muestran igual
// que "rojo" por severidad real de la fila, no por esta tabla.
function nivelDeAlerta(tipo) {
  for (const [color, info] of Object.entries(NIVELES_ALERTA)) { if (info.tipos.includes(tipo)) return color; }
  return null;
}

// Bug 3: notifica a quien este escuchando (dashboard del Admin) que el
// estado de las alertas cambio, para refrescar el bloque de urgentes sin
// esperar al polling de 30s. Mismo nombre de evento que ya usa
// useAlertasNoLeidas en mecanico.html/admin.html.
function notificarAlertasCambiaron() { window.dispatchEvent(new Event("mosa-alertas-changed")); }

async function marcarAlertaVista(id) {
  await sb.from("alertas").update({ visto_en: new Date().toISOString(), estado: "vista", leida_admin: true })
    .eq("id", id).eq("estado", "nueva");
  notificarAlertasCambiaron();
}
async function marcarAlertaEnProceso(id, adminUserId) {
  await sb.from("alertas").update({ estado: "en_proceso", en_proceso_por: adminUserId || null, en_proceso_desde: new Date().toISOString(), leida_admin: true })
    .eq("id", id).in("estado", ["nueva", "vista"]);
  notificarAlertasCambiaron();
}
async function marcarAlertaResuelta(id, adminUserId, justificacion) {
  if (!id) return;
  const update = { estado: "resuelta", resuelto_en: new Date().toISOString(), resuelto_por: adminUserId || null, leida_admin: true };
  if (justificacion) update.justificacion_admin = justificacion;
  await sb.from("alertas").update(update).eq("id", id);
  notificarAlertasCambiaron();
}
// Requerimiento 3: aprobar una herramienta declarada en terreno (alerta
// 'herramienta_nueva') -- la suma al catalogo de la empresa (herramientas_inventario,
// mismo catalogo que gestiona Maestros > Herramientas y que lee el Check
// Diario) y resuelve la alerta en un solo paso.
async function aprobarHerramientaNueva(alerta, adminUserId) {
  const extra = alerta.datos_extra || {};
  const nombre = extra.nombre_herramienta || alerta.titulo;
  const cantidad = extra.cantidad != null ? extra.cantidad : 0;
  const clienteId = extra.empresa_id || alerta.cliente_id;
  const { error } = await sb.from("herramientas_inventario").insert({ id: uuid(), cliente_id: clienteId, nombre, cantidad, activo: true, fecha_ingreso: todayISO() });
  if (error) throw error;
  await marcarAlertaResuelta(alerta.id, adminUserId, null);
}

/* =====================================================================
   ESCALADA AUTOMATICA AL SUPERADMIN. Pensada para correr en un setInterval
   mientras hay un Admin/SuperAdmin con la app abierta (ver nota en la tarea:
   sin cron server-side, esto es "mejor esfuerzo" - si nadie tiene la app
   abierta no corre. Para escalada garantizada haria falta una Edge Function).
===================================================================== */
async function verificarEscaladas(clienteId) {
  const { data: cfgRows, error: e0 } = await sb.from("config_cliente").select("cliente_id,valor").eq("clave", "horas_escalada_alerta");
  if (e0) throw e0;
  const horasPorCliente = {};
  (cfgRows || []).forEach(r => { horasPorCliente[r.cliente_id] = parseFloat(r.valor) || 4; });
  const tiposNivel1 = NIVELES_ALERTA.rojo.tipos;
  let q = sb.from("alertas").select("*").in("estado", ["nueva", "vista"]).in("tipo", tiposNivel1).eq("escalada_superadmin", false);
  q = filtroCliente(q, clienteId);
  const { data: candidatas, error } = await q;
  if (error) throw error;
  const ahora = Date.now();
  let equiposMap = {};
  const eqIds = [...new Set((candidatas || []).map(a => a.equipo_id))].filter(Boolean);
  if (eqIds.length) {
    const { data: eqs } = await sb.from("equipos").select("id_equipo,patente").in("id_equipo", eqIds);
    (eqs || []).forEach(e => { equiposMap[e.id_equipo] = e; });
  }
  let escaladas = 0;
  for (const a of (candidatas || [])) {
    const horasLimite = horasPorCliente[a.cliente_id] || 4;
    const horasTranscurridas = (ahora - new Date(a.creado_en).getTime()) / 3600000;
    if (horasTranscurridas <= horasLimite) continue;
    const ahoraISO = new Date().toISOString();
    await sb.from("alertas").update({ escalada_superadmin: true, escalada_en: ahoraISO }).eq("id", a.id);
    // Rediseño de roles (28/11/2026): ya no se crea una alerta
    // "escalada_sin_resolver" por cada alerta vencida (generaba cientos de
    // avisos repetidos). La escalada al Administrador se calcula en vivo por
    // orden de revision / paquete (admin.html, horasEscaladaPorCliente). Solo
    // se deja la marca escalada_superadmin para las metricas de Gerencia.
    escaladas++;
    continue;
    const eq = equiposMap[a.equipo_id];
    const horasRedondeadas = Math.floor(horasTranscurridas);
    await insertAlerta({
      id: uuid(), cliente_id: a.cliente_id, equipo_id: a.equipo_id || null, mecanico_id: a.mecanico_id || null,
      tipo: "escalada_sin_resolver", severidad: "rojo",
      titulo: `⚠ Sin resolver hace +${horasRedondeadas}hs: ${a.tipo}`,
      descripcion: `Admin no resolvió: ${a.descripcion || a.titulo}. Equipo: ${eq ? eq.patente : "-"} — Pos: ${a.posicion != null ? a.posicion : "-"} — Hace: ${horasRedondeadas}hs`,
      posicion: a.posicion || null, numero_fuego: a.numero_fuego || null,
      leida_mecanico: true, leida_admin: false, leida_superadmin: false
    });
    escaladas++;
  }
  return escaladas;
}

/* =====================================================================
   CAPA DE DATOS DEL ADMIN
   clienteId === null/undefined/"todas" => sin filtro (todas las empresas).
===================================================================== */
function filtroCliente(q, clienteId) {
  return (clienteId && clienteId !== "todas") ? q.eq("cliente_id", clienteId) : q;
}
const adminDb = {
  // Estado actual (ultimo evento) por equipo para HOY, para el widget
  // "Actividad en Faena (En Vivo)" del Dashboard de Admin/SuperAdmin.
  async fetchActividadFaena(clienteId) {
    const desde = new Date(); desde.setHours(0, 0, 0, 0);
    let q = sb.from("sesiones_trabajo")
      .select("id,equipo_id,usuario_id,evento,creado_en,auditoria_id,equipos(patente,numero_interno),usuarios(nombre,apellido)")
      .gte("creado_en", desde.toISOString()).order("creado_en", { ascending: false });
    q = filtroCliente(q, clienteId);
    const { data, error } = await q;
    if (error) throw error;
    const porEquipo = {};
    (data || []).forEach(r => { if (!porEquipo[r.equipo_id]) porEquipo[r.equipo_id] = r; });
    return Object.values(porEquipo).sort((a, b) => (b.creado_en || "").localeCompare(a.creado_en || ""));
  },
  async countEquiposActivos(clienteId) {
    let q = sb.from("equipos").select("id_equipo", { count: "exact", head: true }).eq("activo", true);
    q = filtroCliente(q, clienteId);
    const { count } = await q;
    return count || 0;
  },
  async countAuditoriasHoy(clienteId) {
    let q = sb.from("auditorias").select("id_auditoria", { count: "exact", head: true }).eq("fecha", todayISO());
    q = filtroCliente(q, clienteId);
    const { count } = await q;
    return count || 0;
  },
  async fetchAlertasCriticas(clienteId, soloNoLeidas) {
    let q = sb.from("alertas").select("*").eq("severidad", "rojo").order("creado_en", { ascending: false }).limit(100);
    if (soloNoLeidas) q = q.eq("leida_admin", false);
    q = filtroCliente(q, clienteId);
    const { data, error } = await q;
    if (error) throw error;
    return data || [];
  },
  async countAlertasNoLeidasTotal() {
    // Para la campanita: todas las empresas, sin filtrar por severidad.
    const { count } = await sb.from("alertas").select("id", { count: "exact", head: true }).eq("leida_admin", false);
    return count || 0;
  },
  // Campanita nueva (3 niveles): rojo = nivel 1 sin resolver; punto amarillo
  // extra si hay nivel 2 todavia 'nueva' (sin ni siquiera ver).
  async fetchCampanitaCounts(clienteId) {
    let q1 = sb.from("alertas").select("id", { count: "exact", head: true }).in("tipo", NIVELES_ALERTA.rojo.tipos).neq("estado", "resuelta");
    q1 = filtroCliente(q1, clienteId);
    let q2 = sb.from("alertas").select("id", { count: "exact", head: true }).in("tipo", NIVELES_ALERTA.amarillo.tipos).eq("estado", "nueva");
    q2 = filtroCliente(q2, clienteId);
    const [{ count: nivel1 }, { count: nivel2Sin }] = await Promise.all([q1, q2]);
    return { nivel1: nivel1 || 0, nivel2SinVer: nivel2Sin || 0 };
  },
  async fetchAlertasNivel(clienteId, color) {
    const tipos = (NIVELES_ALERTA[color] || {}).tipos || [];
    let q = sb.from("alertas").select("*").in("tipo", tipos).order("creado_en", { ascending: false }).limit(200);
    q = filtroCliente(q, clienteId);
    const { data, error } = await q;
    if (error) throw error;
    return data || [];
  },
  async fetchAlertasNivel1Pendientes(clienteId) {
    let q = sb.from("alertas").select("*").in("tipo", NIVELES_ALERTA.rojo.tipos).neq("estado", "resuelta").order("creado_en", { ascending: false }).limit(50);
    q = filtroCliente(q, clienteId);
    const { data, error } = await q;
    if (error) throw error;
    return data || [];
  },
  async fetchAlertasEscaladas(clienteId) {
    let q = sb.from("alertas").select("*").eq("escalada_superadmin", true).neq("estado", "resuelta").order("creado_en", { ascending: true });
    q = filtroCliente(q, clienteId);
    const { data, error } = await q;
    if (error) throw error;
    const adminIds = [...new Set((data || []).map(a => a.en_proceso_por))].filter(Boolean);
    let adminMap = {};
    if (adminIds.length) {
      const { data: admins } = await sb.from("usuarios").select("id,nombre,apellido").in("id", adminIds);
      (admins || []).forEach(u => { adminMap[u.id] = u; });
    }
    return (data || []).map(a => ({ ...a, admin: adminMap[a.en_proceso_por] || null }));
  },
  // SuperAdmin > tab Escaladas > "Recordar al Admin": si nadie tomo la alerta
  // todavia (en_proceso_por null) se le avisa a todos los admins activos de
  // esa empresa; si alguien la tiene en_proceso, solo a esa persona.
  async recordarAdmin(alertaEscalada) {
    let destinatarios = [];
    if (alertaEscalada.en_proceso_por) {
      destinatarios = [alertaEscalada.en_proceso_por];
    } else {
      const { data: admins } = await sb.from("usuarios").select("id").eq("rol", "admin").eq("activo", true).eq("cliente_id", alertaEscalada.cliente_id);
      destinatarios = (admins || []).map(a => a.id);
    }
    for (const adminId of destinatarios) {
      await insertAlerta({
        id: uuid(), cliente_id: alertaEscalada.cliente_id, equipo_id: alertaEscalada.equipo_id || null, mecanico_id: null,
        tipo: "recordatorio_admin", severidad: "amarillo", titulo: "Recordatorio: tenés alertas sin resolver",
        descripcion: `${alertaEscalada.titulo} sigue sin resolverse.`,
        leida_mecanico: true, leida_admin: false, leida_superadmin: true
      });
    }
    return destinatarios.length;
  },
  async fetchAlertas(clienteId, opts) {
    opts = opts || {};
    let q = sb.from("alertas").select("*").order("creado_en", { ascending: false }).limit(200);
    if (opts.soloNoLeidas) q = q.eq("leida_admin", false);
    if (opts.soloCriticas) q = q.eq("severidad", "rojo");
    q = filtroCliente(q, clienteId);
    const { data, error } = await q;
    if (error) throw error;
    return data || [];
  },
  async marcarAlertaLeida(id) {
    await marcarAlertaVista(id);
    await sb.from("alertas").update({ leida_admin: true }).eq("id", id);
    notificarAlertasCambiaron();
  },
  async fetchPctInstructivoHoy(clienteId) {
    // auditorias_receta no tiene "fecha" propia -> se filtra por creado_en del dia.
    let q = sb.from("auditorias_receta").select("pct_receta_seguida,creado_en");
    q = filtroCliente(q, clienteId);
    const { data, error } = await q;
    if (error) throw error;
    const hoy = todayISO();
    const vals = (data || []).filter(r => (r.creado_en || "").slice(0, 10) === hoy && r.pct_receta_seguida != null).map(r => r.pct_receta_seguida);
    if (!vals.length) return null;
    return Math.round(vals.reduce((a, b) => a + b, 0) / vals.length);
  },
  async fetchInstructivosPendientes(clienteId) {
    let q = sb.from("auditorias_receta").select("id,auditoria_id,estado,tareas_pendientes,total_tareas").in("estado", ["pendiente", "parcial"]);
    q = filtroCliente(q, clienteId);
    const { data: recetas, error } = await q;
    if (error) throw error;
    if (!recetas || !recetas.length) return [];
    const auditoriaIds = recetas.map(r => r.auditoria_id);
    const { data: auds } = await sb.from("auditorias").select("id_auditoria,equipo_id,fecha").in("id_auditoria", auditoriaIds);
    const equipoIds = [...new Set((auds || []).map(a => a.equipo_id))].filter(Boolean);
    let equiposMap = {};
    if (equipoIds.length) {
      const { data: eqs } = await sb.from("equipos").select("id_equipo,patente,numero_interno").in("id_equipo", equipoIds);
      (eqs || []).forEach(e => { equiposMap[e.id_equipo] = e; });
    }
    const audMap = {};
    (auds || []).forEach(a => { audMap[a.id_auditoria] = a; });
    return recetas.map(r => {
      const a = audMap[r.auditoria_id] || {};
      const eq = equiposMap[a.equipo_id] || {};
      return { patente: eq.patente || "-", numero_interno: eq.numero_interno || null, estado: r.estado, tareas_pendientes: r.tareas_pendientes, total_tareas: r.total_tareas, fecha: a.fecha || null };
    }).sort((x, y) => (x.fecha || "").localeCompare(y.fecha || ""));
  },
  // Fix 2: usa getInventarioNeumaticos (misma fuente que check diario/cierre/
  // Maestros>Inventario) para los conteos por bodega. "en_equipo" ya es una
  // bodega mas (BODEGA_ESTADOS.EN_EQUIPO) y sale de la misma consulta.
  async fetchStockRapido(clienteId) {
    const bodegas = await getInventarioNeumaticos(clienteId);
    const conteos = { nuevo: 0, transito: 0, reparacion: 0, retiro_desgaste: 0, retiro_dano: 0, retiro_otro: 0, para_recauchar: 0, recauchado: 0, en_equipo: 0, nfu: 0 };
    Object.entries(bodegas).forEach(([k, v]) => { if (conteos[k] !== undefined) conteos[k] = v; });
    return conteos;
  },
  async fetchMecanicosEnJornada(clienteId) {
    let q = sb.from("usuarios").select("id,nombre,apellido,cliente_id").eq("rol", "mecanico").eq("activo", true);
    q = filtroCliente(q, clienteId);
    const { data: mecs, error } = await q;
    if (error) throw error;
    if (!mecs || !mecs.length) return [];
    const ids = mecs.map(m => m.id);
    const { data: turnos } = await sb.from("cierre_dia").select("*").eq("fecha", todayISO()).in("mecanico_id", ids).order("creado_en", { ascending: false });
    const turnoPorMecanico = {};
    (turnos || []).forEach(t => { if (!turnoPorMecanico[t.mecanico_id]) turnoPorMecanico[t.mecanico_id] = t; }); // el primero es el mas reciente (orden desc)
    return mecs.map(m => {
      const t = turnoPorMecanico[m.id] || null;
      let estado = "sin_iniciar";
      if (t) estado = t.cerrado ? "cerrado" : "activo";
      // Bloqueado = tiene una solicitud de desbloqueo pendiente (leida_admin=false).
      return { ...m, turno: t, estado };
    });
  },
  async fetchSolicitudesDesbloqueoPendientes(clienteId) {
    let q = sb.from("alertas").select("*").eq("tipo", "solicitud_desbloqueo").eq("leida_admin", false).order("creado_en", { ascending: false });
    q = filtroCliente(q, clienteId);
    const { data, error } = await q;
    if (error) throw error;
    return data || [];
  },
  // Opcion 1: iniciar nuevo turno para el mismo mecanico/empresa.
  async iniciarNuevoTurno(mecanico, alertaId) {
    const hoy = todayISO();
    const { data: turnosHoy } = await sb.from("cierre_dia").select("turno").eq("mecanico_id", mecanico.id).eq("fecha", hoy).order("turno", { ascending: false }).limit(1);
    const turnoSiguiente = (turnosHoy && turnosHoy[0] && turnosHoy[0].turno ? turnosHoy[0].turno : 1) + 1;
    const { error } = await sb.from("cierre_dia").insert({
      id: uuid(), cliente_id: mecanico.cliente_id, mecanico_id: mecanico.id, fecha: hoy,
      turno: turnoSiguiente, hora_inicio: null, cerrado: false,
      auditorias_realizadas: 0, cambios_realizados: 0, regulaciones_psi: 0, retorqueos: 0, rotaciones: 0, reparaciones: 0
    });
    if (error) throw error;
    await aprobarDesbloqueo(mecanico, alertaId);
  },
  // Opcion 2: cambiar de empresa + iniciar nuevo turno en la nueva empresa.
  async cambiarEmpresaMecanico(mecanico, nuevoClienteId, alertaId) {
    const { error: e0 } = await sb.from("usuarios").update({ cliente_id: nuevoClienteId }).eq("id", mecanico.id);
    if (e0) throw e0;
    const hoy = todayISO();
    const { data: turnosHoy } = await sb.from("cierre_dia").select("turno").eq("mecanico_id", mecanico.id).eq("fecha", hoy).order("turno", { ascending: false }).limit(1);
    const turnoSiguiente = (turnosHoy && turnosHoy[0] && turnosHoy[0].turno ? turnosHoy[0].turno : 1) + 1;
    const { error } = await sb.from("cierre_dia").insert({
      id: uuid(), cliente_id: nuevoClienteId, mecanico_id: mecanico.id, fecha: hoy,
      turno: turnoSiguiente, hora_inicio: null, cerrado: false,
      auditorias_realizadas: 0, cambios_realizados: 0, regulaciones_psi: 0, retorqueos: 0, rotaciones: 0, reparaciones: 0
    });
    if (error) throw error;
    await aprobarDesbloqueo(mecanico, alertaId);
  }
};
async function aprobarDesbloqueo(mecanico, alertaId) {
  if (alertaId) {
    await sb.from("alertas").update({ leida_admin: true }).eq("id", alertaId);
    await marcarAlertaResuelta(alertaId, null, null);
  }
  await insertAlerta({
    id: uuid(), cliente_id: mecanico.cliente_id, equipo_id: null, mecanico_id: mecanico.id,
    tipo: "desbloqueo_aprobado", severidad: "info",
    titulo: "Tu jornada fue desbloqueada por el administrador",
    descripcion: "Ya podés volver a iniciar tu jornada.",
    leida_mecanico: false, leida_admin: true, leida_superadmin: false
  });
}

/* =====================================================================
   JORNADA (vista admin) — actividad del dia en todas las empresas o la
   empresa filtrada.
===================================================================== */
async function fetchMovimientosHoy(clienteId) {
  const hoy = todayISO();
  let equipoIds = null;
  if (clienteId && clienteId !== "todas") {
    const { data: eqs } = await sb.from("equipos").select("id_equipo").eq("cliente_id", clienteId);
    equipoIds = (eqs || []).map(e => e.id_equipo);
    if (!equipoIds.length) return { auditorias: [], cambios: [] };
  }
  let qa = sb.from("auditorias").select("id_auditoria,equipo_id,numero_auditoria,creado_en,bultero_id").eq("fecha", hoy).order("creado_en", { ascending: false });
  qa = filtroCliente(qa, clienteId);
  let qc = sb.from("cambios_neumaticos").select("id_cambio,equipo_id,numero_cambio,creado_en,bultero_id").eq("fecha", hoy).order("creado_en", { ascending: false });
  if (equipoIds) qc = qc.in("equipo_id", equipoIds);
  const [{ data: auds }, { data: cams }] = await Promise.all([qa, qc]);
  const equipoIdsTodos = [...new Set([...(auds || []).map(a => a.equipo_id), ...(cams || []).map(c => c.equipo_id)])].filter(Boolean);
  const mecIdsTodos = [...new Set([...(auds || []).map(a => a.bultero_id), ...(cams || []).map(c => c.bultero_id)])].filter(Boolean);
  const [{ data: eqs }, { data: mecs }] = await Promise.all([
    equipoIdsTodos.length ? sb.from("equipos").select("id_equipo,patente,numero_interno").in("id_equipo", equipoIdsTodos) : Promise.resolve({ data: [] }),
    mecIdsTodos.length ? sb.from("usuarios").select("id,nombre,apellido").in("id", mecIdsTodos) : Promise.resolve({ data: [] })
  ]);
  const eqMap = {}; (eqs || []).forEach(e => { eqMap[e.id_equipo] = e; });
  const mecMap = {}; (mecs || []).forEach(m => { mecMap[m.id] = m; });
  const conEtiquetas = (rows) => rows.map(r => ({ ...r, equipo: eqMap[r.equipo_id] || null, mecanico: mecMap[r.bultero_id] || null }));
  return { auditorias: conEtiquetas(auds || []), cambios: conEtiquetas(cams || []) };
}
async function fetchCierresHoy(clienteId) {
  let q = sb.from("cierre_dia").select("*").eq("fecha", todayISO()).order("creado_en", { ascending: false });
  q = filtroCliente(q, clienteId);
  const { data, error } = await q;
  if (error) throw error;
  const mecIds = [...new Set((data || []).map(c => c.mecanico_id))].filter(Boolean);
  let mecMap = {};
  if (mecIds.length) {
    const { data: mecs } = await sb.from("usuarios").select("id,nombre,apellido").in("id", mecIds);
    (mecs || []).forEach(m => { mecMap[m.id] = m; });
  }
  return (data || []).map(c => ({ ...c, mecanico: mecMap[c.mecanico_id] || null }));
}

/* =====================================================================
   JORNADA (admin) — "Inicio del dia": mecanicos + check diario de hoy
   (equivalente a un LEFT JOIN, hecho en dos consultas ya que PostgREST no
   tiene una FK declarada entre check_diario.bultero_id y usuarios.id),
   mas las discrepancias de inventario detectadas por ese check y su
   resolucion (aprobar/rechazar) por el Admin.
===================================================================== */
async function fetchInicioDelDia(clienteId) {
  let q = sb.from("usuarios").select("id,nombre,apellido,cliente_id").eq("rol", "mecanico").eq("activo", true);
  q = filtroCliente(q, clienteId);
  const { data: mecs, error } = await q;
  if (error) throw error;
  if (!mecs || !mecs.length) return [];
  const ids = mecs.map(m => m.id);
  const { data: checks } = await sb.from("check_diario").select("*").eq("fecha", todayISO()).in("bultero_id", ids);
  const checkMap = {};
  (checks || []).forEach(c => { checkMap[c.bultero_id] = c; });
  return mecs.map(m => ({ ...m, check: checkMap[m.id] || null })).sort((a, b) => {
    const ha = a.check && a.check.hora_inicio, hb = b.check && b.check.hora_inicio;
    if (!ha && !hb) return 0;
    if (!ha) return 1;
    if (!hb) return -1;
    return ha.localeCompare(hb);
  });
}
async function fetchHerramientasCheck(novedadId) {
  const { data, error } = await sb.from("check_diario_herramientas").select("*").eq("novedad_id", novedadId).order("herramienta");
  if (error) throw error;
  return data || [];
}
async function fetchDiscrepanciasPendientes(mecanicoId, fecha) {
  const { data, error } = await sb.from("discrepancias_inventario").select("*")
    .eq("mecanico_id", mecanicoId).eq("fecha", fecha).eq("resuelta", false).eq("origen", "check_diario")
    .order("creado_en", { ascending: true });
  if (error) throw error;
  return data || [];
}
async function resolverDiscrepancia(discrepancia, aprobar, justificacion, adminUserId) {
  const { error } = await sb.from("discrepancias_inventario").update({
    resuelta: true,
    observacion_admin: aprobar ? justificacion : "Rechazado por Admin",
    resuelto_por: adminUserId, resuelto_en: new Date().toISOString()
  }).eq("id", discrepancia.id);
  if (error) throw error;
  // El inventario de neumaticos se recalcula solo (se lee en vivo desde
  // neumaticos, no hay tabla de stock separada) - nada que actualizar acá.
  // Herramientas si tienen un campo "cantidad" real en herramientas_inventario:
  // al aprobar, se ajusta al valor fisico contado por el mecanico.
  if (aprobar && discrepancia.tipo_item === "herramienta") {
    await sb.from("herramientas_inventario").update({ cantidad: discrepancia.valor_fisico })
      .eq("cliente_id", discrepancia.cliente_id).eq("nombre", discrepancia.item_detalle);
  }
  await insertAlerta({
    id: uuid(), cliente_id: discrepancia.cliente_id, equipo_id: discrepancia.equipo_id || null, mecanico_id: discrepancia.mecanico_id,
    tipo: "discrepancia_resuelta", severidad: "info",
    titulo: aprobar ? "Tu discrepancia del check diario fue aprobada" : "Tu discrepancia del check diario fue rechazada",
    descripcion: `${discrepancia.item_detalle}: sistema ${discrepancia.valor_sistema} · físico ${discrepancia.valor_fisico}`,
    leida_mecanico: false, leida_admin: true, leida_superadmin: false
  });
  // Bug 2: la alerta original ("discrepancia_inventario") que le avisa al
  // Admin de esta discrepancia debe quedar leida al resolverla, si no la
  // campanita la sigue contando aunque ya este resuelta. No hay FK directa
  // discrepancia->alerta (una alerta agrupa varias filas del mismo check
  // diario), asi que se matchea por mecanico_id + tipo (sin filtrar por
  // fecha exacta: creado_en es UTC y discrepancia.fecha es la fecha local
  // del mecanico, pueden no coincidir cerca de medianoche — mismo gotcha
  // que en fetchAlertas/resolverDiscrepanciaAuditoria).
  await sb.from("alertas").update({ leida_admin: true, leida_superadmin: true })
    .eq("mecanico_id", discrepancia.mecanico_id).eq("tipo", "discrepancia_inventario")
    .eq("leida_admin", false);
  notificarAlertasCambiaron();
}
async function countDiscrepanciasPendientes(clienteId) {
  let q = sb.from("discrepancias_inventario").select("id", { count: "exact", head: true }).eq("resuelta", false).eq("origen", "check_diario");
  q = filtroCliente(q, clienteId);
  const { count } = await q;
  return count || 0;
}
async function countDiscrepanciasResueltasHoy(clienteId) {
  const hoy = todayISO();
  let q = sb.from("discrepancias_inventario").select("resuelto_en").eq("resuelta", true).eq("origen", "check_diario");
  q = filtroCliente(q, clienteId);
  const { data, error } = await q;
  if (error) throw error;
  return (data || []).filter(d => (d.resuelto_en || "").slice(0, 10) === hoy).length;
}

/* =====================================================================
   JORNADA · MOVIMIENTOS DEL DIA (admin) — alertas criticas, discrepancias
   de auditoria, instructivos en curso y hoja de cambio/intervenciones,
   todo filtrado al dia de hoy.
===================================================================== */
async function fetchAlertasCriticasHoy(clienteId) {
  let q = sb.from("alertas").select("*").eq("severidad", "rojo").eq("leida_admin", false).order("creado_en", { ascending: false });
  q = filtroCliente(q, clienteId);
  const { data, error } = await q;
  if (error) throw error;
  const hoy = todayISO();
  const hoyAlertas = (data || []).filter(a => (a.creado_en || "").slice(0, 10) === hoy);
  const eqIds = [...new Set(hoyAlertas.map(a => a.equipo_id))].filter(Boolean);
  let eqMap = {};
  if (eqIds.length) {
    const { data: eqs } = await sb.from("equipos").select("id_equipo,patente,numero_interno").in("id_equipo", eqIds);
    (eqs || []).forEach(e => { eqMap[e.id_equipo] = e; });
  }
  return hoyAlertas.map(a => ({ ...a, equipo: eqMap[a.equipo_id] || null }));
}

async function fetchDiscrepanciasAuditoriaHoy(clienteId) {
  let q = sb.from("discrepancias_inventario").select("*").eq("origen", "auditoria").eq("fecha", todayISO()).eq("resuelta", false).order("creado_en", { ascending: false });
  q = filtroCliente(q, clienteId);
  const { data, error } = await q;
  if (error) throw error;
  if (!data || !data.length) return [];
  const equipoIds = [...new Set(data.map(d => d.equipo_id))].filter(Boolean);
  const mecIds = [...new Set(data.map(d => d.mecanico_id))].filter(Boolean);
  const [{ data: eqs }, { data: mecs }] = await Promise.all([
    equipoIds.length ? sb.from("equipos").select("id_equipo,patente,numero_interno").in("id_equipo", equipoIds) : Promise.resolve({ data: [] }),
    mecIds.length ? sb.from("usuarios").select("id,nombre,apellido").in("id", mecIds) : Promise.resolve({ data: [] })
  ]);
  const eqMap = {}; (eqs || []).forEach(e => { eqMap[e.id_equipo] = e; });
  const mecMap = {}; (mecs || []).forEach(m => { mecMap[m.id] = m; });
  return data.map(d => ({ ...d, equipo: eqMap[d.equipo_id] || null, mecanico: mecMap[d.mecanico_id] || null }));
}

// Requerimiento: al mecanico no se lo traba nunca por una discrepancia --
// enviarAuditoria ya reasigna equipo_actual/posicion_actual del neumatico
// FISICO encontrado de inmediato, con o sin discrepancia (ver mas arriba).
// Esta funcion ya NO decide si se reasigna o no (eso ya paso); solo resuelve
// que pasa con el neumatico que el SISTEMA tenia antes en esa posicion
// (queda "huerfano" -- sigue figurando en su equipo, sin posicion, ver el
// paso que libera posicion_actual en enviarAuditoria) y deja constancia de
// la revision del Admin.
async function resolverDiscrepanciaAuditoria(discrepancia, aprobar, justificacion, adminUser) {
  if (aprobar) {
    const campo = discrepancia.tipo_discrepancia || "numero_fuego";
    // El neumatico que el sistema tenia antes en esa posicion sale sin
    // registro formal -> transito. (marca/medida ya se corrigieron solas en
    // enviarAuditoria, nada mas que hacer aca para ese caso).
    if (campo === "numero_fuego" && discrepancia.valor_sistema) {
      await sb.from("neumaticos").update({ equipo_actual: null, posicion_actual: null, bodega: "transito" })
        .eq("cliente_id", discrepancia.cliente_id).eq("numero_fuego", discrepancia.valor_sistema);
    }
  }
  const { error } = await sb.from("discrepancias_inventario").update({
    resuelta: true, observacion_admin: aprobar ? justificacion : "Rechazado",
    resuelto_por: adminUser.id, resuelto_en: new Date().toISOString()
  }).eq("id", discrepancia.id);
  if (error) throw error;

  // Bug 2: marcar leida la alerta "neumatico_no_registrado" que generó esta
  // discrepancia (construirYGuardarAuditoria la crea con equipo_id/posicion/
  // numero_fuego=valor_fisico) — si no, sigue contando en la campanita del
  // Admin aunque la discrepancia ya este resuelta.
  await sb.from("alertas").update({ leida_admin: true, leida_superadmin: true })
    .eq("tipo", "neumatico_no_registrado").eq("equipo_id", discrepancia.equipo_id)
    .eq("posicion", discrepancia.posicion).eq("numero_fuego", discrepancia.valor_fisico)
    .eq("leida_admin", false);
  notificarAlertasCambiaron();

  // Best-effort: reflejar la resolucion en el JSONB de la auditoria (no bloquea si falla).
  try {
    const { data: auds } = await sb.from("auditorias").select("id_auditoria").eq("equipo_id", discrepancia.equipo_id).eq("fecha", discrepancia.fecha).order("creado_en", { ascending: false }).limit(1);
    if (auds && auds.length) {
      const { data: recetas } = await sb.from("auditorias_receta").select("id,posiciones_alerta").eq("auditoria_id", auds[0].id_auditoria).limit(1);
      if (recetas && recetas.length) {
        const pa = recetas[0].posiciones_alerta || {};
        const lista = Array.isArray(pa.discrepancias_neumaticos) ? pa.discrepancias_neumaticos : [];
        const actualizada = lista.map(d => (d.posicion === discrepancia.posicion && (CAMPO_LABELS[d.campo] || d.campo) === discrepancia.item_detalle)
          ? { ...d, aprobada: aprobar, aprobada_por: adminUser.nombre, justificacion }
          : d);
        await sb.from("auditorias_receta").update({ posiciones_alerta: { ...pa, discrepancias_neumaticos: actualizada }, discrepancias_neumaticos: actualizada }).eq("id", recetas[0].id);
      }
    }
  } catch (e) { console.error("No se pudo actualizar el detalle de la receta", e); }
}

async function fetchInstructivosHoy(clienteId) {
  // Ojo timezone (gotcha ya documentado en el proyecto): antes esto filtraba
  // por receta.creado_en (timestamptz UTC) recortado a fecha y comparado
  // contra todayISO() (fecha LOCAL de Chile) -> una auditoria hecha de noche
  // en Chile cae en el dia UTC siguiente y desaparecia de "Instructivos del
  // dia" sin ningun error visible. auditorias.fecha ya viene en la fecha
  // local (todayISO() al crearla), asi que hay que filtrar por ahi.
  const hoy = todayISO();
  let qa = sb.from("auditorias").select("id_auditoria,equipo_id,bultero_id,fecha,creado_en").eq("fecha", hoy);
  qa = filtroCliente(qa, clienteId);
  const { data: auds, error: e1 } = await qa;
  if (e1) throw e1;
  if (!auds || !auds.length) return [];
  const auditoriaIds = auds.map(a => a.id_auditoria);
  const { data: recetas, error: e2 } = await sb.from("auditorias_receta").select("*").in("auditoria_id", auditoriaIds);
  if (e2) throw e2;
  const audMap = {}; auds.forEach(a => { audMap[a.id_auditoria] = a; });
  const equipoIds = [...new Set(auds.map(a => a.equipo_id))].filter(Boolean);
  const mecIds = [...new Set(auds.map(a => a.bultero_id))].filter(Boolean);
  const [{ data: eqs }, { data: mecs }] = await Promise.all([
    equipoIds.length ? sb.from("equipos").select("id_equipo,patente,numero_interno").in("id_equipo", equipoIds) : Promise.resolve({ data: [] }),
    mecIds.length ? sb.from("usuarios").select("id,nombre,apellido").in("id", mecIds) : Promise.resolve({ data: [] })
  ]);
  const eqMap = {}; (eqs || []).forEach(e => { eqMap[e.id_equipo] = e; });
  const mecMap = {}; (mecs || []).forEach(m => { mecMap[m.id] = m; });
  return (recetas || []).map(r => {
    const a = audMap[r.auditoria_id] || {};
    return { ...r, equipo: eqMap[a.equipo_id] || null, mecanico: mecMap[a.bultero_id] || null, hora: (a.creado_en || "").slice(11, 16) };
  }).sort((x, y) => (y.creado_en || "").localeCompare(x.creado_en || ""));
}

async function fetchMovimientosEnVivoHoy(clienteId) {
  const hoy = todayISO();
  let equipoIds = null;
  if (clienteId && clienteId !== "todas") {
    const { data: eqs } = await sb.from("equipos").select("id_equipo").eq("cliente_id", clienteId);
    equipoIds = (eqs || []).map(e => e.id_equipo);
    if (!equipoIds.length) return [];
  }
  // cambio_detalle no tiene cliente_id/fecha propia: se ubica via cambios_neumaticos.
  let qCambios = sb.from("cambios_neumaticos").select("id_cambio,equipo_id,bultero_id,fecha").eq("fecha", hoy);
  if (equipoIds) qCambios = qCambios.in("equipo_id", equipoIds);
  const { data: cambios } = await qCambios;
  const cambioMap = {}; (cambios || []).forEach(c => { cambioMap[c.id_cambio] = c; });
  const cambioIds = Object.keys(cambioMap);

  let detalle = [];
  if (cambioIds.length) {
    const { data } = await sb.from("cambio_detalle").select("*").in("cambio_id", cambioIds);
    detalle = data || [];
  }

  let qInterv = sb.from("intervenciones").select("*").eq("fecha", hoy);
  qInterv = filtroCliente(qInterv, clienteId);
  const { data: intervenciones } = await qInterv;

  const equipoIdsTodos = [...new Set([...detalle.map(d => cambioMap[d.cambio_id] && cambioMap[d.cambio_id].equipo_id), ...(intervenciones || []).map(i => i.equipo_id)])].filter(Boolean);
  const mecIdsTodos = [...new Set([...detalle.map(d => cambioMap[d.cambio_id] && cambioMap[d.cambio_id].bultero_id), ...(intervenciones || []).map(i => i.mecanico_id)])].filter(Boolean);
  const [{ data: eqs2 }, { data: mecs2 }] = await Promise.all([
    equipoIdsTodos.length ? sb.from("equipos").select("id_equipo,patente,numero_interno").in("id_equipo", equipoIdsTodos) : Promise.resolve({ data: [] }),
    mecIdsTodos.length ? sb.from("usuarios").select("id,nombre,apellido").in("id", mecIdsTodos) : Promise.resolve({ data: [] })
  ]);
  const eqMap = {}; (eqs2 || []).forEach(e => { eqMap[e.id_equipo] = e; });
  const mecMap = {}; (mecs2 || []).forEach(m => { mecMap[m.id] = m; });

  const cambiosFeed = detalle.map(d => {
    const c = cambioMap[d.cambio_id] || {};
    let foto_url = null;
    if (d.tipo === "entra") {
      const checkpoint = (intervenciones || []).find(i =>
        i.tipo === "checkpoint" && i.equipo_id === c.equipo_id &&
        i.posicion === d.posicion && i.numero_fuego === d.numero_fuego && i.fecha === c.fecha
      );
      if (checkpoint) foto_url = checkpoint.foto_url || null;
    }
    return {
      kind: "cambio", id: d.id, creado_en: d.creado_en,
      equipo: eqMap[c.equipo_id] || null, mecanico: mecMap[c.bultero_id] || null,
      tipo: d.tipo, numero_fuego: d.numero_fuego, posicion: d.posicion,
      motivo_salida: d.motivo_salida, estado: d.estado, milimetros: d.milimetros, psi: d.psi,
      foto_url
    };
  });
  const intervFeed = (intervenciones || []).map(i => ({
    kind: "intervencion", id: i.id, creado_en: i.creado_en,
    equipo: eqMap[i.equipo_id] || null, mecanico: mecMap[i.mecanico_id] || null,
    tipo: i.tipo, posicion: i.posicion, numero_fuego: i.numero_fuego, psi_nuevo: i.psi_nuevo,
    foto_url: i.foto_url || null
  }));
  return [...cambiosFeed, ...intervFeed].sort((a, b) => (b.creado_en || "").localeCompare(a.creado_en || ""));
}

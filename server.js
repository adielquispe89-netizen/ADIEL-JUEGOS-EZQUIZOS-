'use strict';

/*
  DUELO DE SABERES · servidor

  Usa solo módulos que Node.js ya trae, así que no hay que instalar nada.
  Para iniciarlo:                                   node server.js
  Para que se reinicie solo al guardar cambios:     node --watch server.js
*/

const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

// ───────────── CONFIGURACIÓN (cambia estos valores a tu gusto) ─────────────
const PUERTO = Number(process.env.PORT) || 3000;
const RONDAS = 10;                 // preguntas por partida
const SEGUNDOS_PREGUNTA = 20;      // tiempo para responder cada pregunta
const SEGUNDOS_GIRAR = 20;         // si nadie gira la ruleta, gira sola
const MS_GIRO = 4500;              // duración de la animación de la ruleta
const MS_PAUSA_GIRO = 1800;        // pausa mostrando la categoría que salió
const MS_VER_RESPUESTA = 5000;     // tiempo para ver la respuesta correcta
const PUNTOS_ACIERTO = 10;         // puntos por acertar
const PUNTOS_BONUS_RAPIDEZ = 5;    // puntos extra máximos por responder rápido
const MAX_SALAS = 500;             // límite de salas abiertas a la vez
// ─────────────────────────────────────────────────────────────────────────────

const CARPETA_PUBLICA = path.join(__dirname, 'public');
const RUTA_PREGUNTAS = path.join(__dirname, 'preguntas.json');
const COLOR_VALIDO = /^#[0-9a-fA-F]{3,8}$/;

// ───────────── Preguntas ─────────────

function preguntaValida(p) {
  return p && typeof p.pregunta === 'string' && typeof p.correcta === 'string' &&
    Array.isArray(p.incorrectas) && p.incorrectas.length === 3 &&
    p.incorrectas.every((x) => typeof x === 'string');
}

function cargarBanco() {
  const crudo = JSON.parse(fs.readFileSync(RUTA_PREGUNTAS, 'utf8'));
  const banco = [];
  for (const c of crudo.categorias || []) {
    const todas = c.preguntas || [];
    const buenas = todas.filter(preguntaValida);
    if (buenas.length < todas.length) {
      console.warn(`⚠ "${c.nombre}": se ignoraron ${todas.length - buenas.length} pregunta(s) mal escritas.`);
    }
    if (buenas.length > 0) {
      banco.push({
        nombre: String(c.nombre),
        color: COLOR_VALIDO.test(c.color) ? c.color : '#cccccc',
        preguntas: buenas
      });
    }
  }
  if (banco.length < 2) throw new Error('Se necesitan al menos 2 categorías con preguntas válidas.');
  return banco;
}

let ultimoBanco;
try {
  ultimoBanco = cargarBanco();
} catch (e) {
  console.error('✖ Revisa preguntas.json:', e.message);
  process.exit(1);
}

// Se vuelve a leer el archivo en cada partida nueva: puedes editar las
// preguntas sin reiniciar el servidor.
function bancoActual() {
  try {
    ultimoBanco = cargarBanco();
  } catch (e) {
    console.warn('⚠ No se pudo leer preguntas.json; se usa la última versión buena.', e.message);
  }
  return ultimoBanco;
}

// ───────────── Utilidades ─────────────

const salas = new Map();

function falla(estado, mensaje) {
  return { estado, mensaje };
}

function mezclar(lista) {
  const a = [...lista];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const LETRAS_CODIGO = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

function codigoNuevo() {
  let codigo;
  do {
    codigo = Array.from({ length: 4 }, () => LETRAS_CODIGO[crypto.randomInt(LETRAS_CODIGO.length)]).join('');
  } while (salas.has(codigo));
  return codigo;
}

function limpiarNombre(nombre, porDefecto) {
  const limpio = String(nombre || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 20);
  return limpio || porDefecto;
}

function nuevoJugador(nombre, porDefecto) {
  return {
    id: crypto.randomBytes(12).toString('hex'),
    nombre: limpiarNombre(nombre, porDefecto),
    puntos: 0,
    opcion: null,       // opción elegida en la pregunta actual
    tiempo: 0,          // momento en que respondió
    conexiones: new Set()
  };
}

function programar(sala, ms, accion) {
  clearTimeout(sala.timer);
  sala.timer = setTimeout(accion, ms);
}

// ───────────── Lógica del juego ─────────────

function crearSala(datos) {
  if (salas.size >= MAX_SALAS) throw falla(503, 'Hay demasiadas salas abiertas. Intenta más tarde.');
  const codigo = codigoNuevo();
  const jugador = nuevoJugador(datos.nombre, 'Jugador 1');
  salas.set(codigo, {
    codigo,
    jugadores: [jugador],
    fase: 'espera',       // espera → girar → girando → pregunta → resultado → … → fin
    ronda: 0,
    turno: 0,             // índice del jugador que gira la ruleta
    banco: bancoActual(),
    usadas: {},
    giro: null,
    pregunta: null,
    resultado: null,
    finTiempo: null,
    timer: null,
    actividad: Date.now()
  });
  return { codigo, jugadorId: jugador.id };
}

function unirseASala(datos) {
  const codigo = String(datos.codigo || '').trim().toUpperCase();
  const sala = salas.get(codigo);
  if (!sala) throw falla(404, 'No existe una sala con ese código.');
  if (sala.jugadores.length >= 2) throw falla(409, 'Esa sala ya tiene dos jugadores.');
  const jugador = nuevoJugador(datos.nombre, 'Jugador 2');
  sala.jugadores.push(jugador);
  sala.actividad = Date.now();
  empezarPartida(sala);
  return { codigo, jugadorId: jugador.id };
}

function empezarPartida(sala) {
  sala.banco = bancoActual();
  sala.usadas = {};
  sala.ronda = 0;
  sala.jugadores.forEach((j) => { j.puntos = 0; });
  siguienteRonda(sala);
}

function siguienteRonda(sala) {
  sala.ronda += 1;
  if (sala.ronda > RONDAS) return terminar(sala);
  sala.fase = 'girar';
  sala.turno = (sala.ronda - 1) % 2;   // los jugadores se turnan para girar
  sala.giro = null;
  sala.pregunta = null;
  sala.resultado = null;
  sala.finTiempo = null;
  sala.jugadores.forEach((j) => { j.opcion = null; j.tiempo = 0; });
  programar(sala, SEGUNDOS_GIRAR * 1000, () => girar(sala));
  transmitir(sala);
}

function elegirPregunta(sala, indiceCategoria) {
  const categoria = sala.banco[indiceCategoria];
  if (!sala.usadas[indiceCategoria]) sala.usadas[indiceCategoria] = new Set();
  const usadas = sala.usadas[indiceCategoria];
  let libres = categoria.preguntas.map((_, i) => i).filter((i) => !usadas.has(i));
  if (libres.length === 0) {          // ya salieron todas: se vuelve a empezar
    usadas.clear();
    libres = categoria.preguntas.map((_, i) => i);
  }
  const elegida = libres[Math.floor(Math.random() * libres.length)];
  usadas.add(elegida);
  const p = categoria.preguntas[elegida];
  const opciones = mezclar([p.correcta, ...p.incorrectas]);   // el orden cambia cada vez
  return {
    categoria: categoria.nombre,
    color: categoria.color,
    texto: p.pregunta,
    opciones,
    correcta: opciones.indexOf(p.correcta),
    explicacion: typeof p.explicacion === 'string' ? p.explicacion : ''
  };
}

function girar(sala) {
  if (sala.fase !== 'girar') return;
  const indice = Math.floor(Math.random() * sala.banco.length);
  sala.pregunta = elegirPregunta(sala, indice);
  sala.giro = {
    indice,                                          // categoría donde cae la ruleta
    desfase: 0.15 + Math.random() * 0.7,             // dónde cae dentro de la categoría
    vueltas: 4 + Math.floor(Math.random() * 3),      // vueltas completas
    inicio: Date.now(),
    duracion: MS_GIRO
  };
  sala.fase = 'girando';
  programar(sala, MS_GIRO + MS_PAUSA_GIRO, () => abrirPregunta(sala));
  transmitir(sala);
}

function abrirPregunta(sala) {
  if (sala.fase !== 'girando') return;
  sala.fase = 'pregunta';
  sala.finTiempo = Date.now() + SEGUNDOS_PREGUNTA * 1000;
  programar(sala, SEGUNDOS_PREGUNTA * 1000 + 300, () => cerrarPregunta(sala));
  transmitir(sala);
}

function responder(sala, idx, opcion) {
  if (sala.fase !== 'pregunta') throw falla(409, 'No hay una pregunta abierta.');
  const jugador = sala.jugadores[idx];
  if (jugador.opcion !== null) throw falla(409, 'Ya respondiste esta pregunta.');
  if (!Number.isInteger(opcion) || opcion < 0 || opcion >= sala.pregunta.opciones.length) {
    throw falla(400, 'Opción inválida.');
  }
  jugador.opcion = opcion;
  jugador.tiempo = Date.now();
  if (sala.jugadores.every((j) => j.opcion !== null)) cerrarPregunta(sala);
  else transmitir(sala);
}

function cerrarPregunta(sala) {
  if (sala.fase !== 'pregunta') return;
  const total = SEGUNDOS_PREGUNTA * 1000;
  const respuestas = sala.jugadores.map((j) => {
    const acierto = j.opcion === sala.pregunta.correcta;
    let puntos = 0;
    if (acierto) {
      const restante = Math.max(0, sala.finTiempo - j.tiempo);
      puntos = PUNTOS_ACIERTO + Math.round(PUNTOS_BONUS_RAPIDEZ * Math.min(1, restante / total));
    }
    j.puntos += puntos;
    return { opcion: j.opcion, acierto, puntos };
  });
  sala.resultado = {
    correcta: sala.pregunta.correcta,
    respuestas,
    explicacion: sala.pregunta.explicacion
  };
  sala.fase = 'resultado';
  programar(sala, MS_VER_RESPUESTA, () => siguienteRonda(sala));
  transmitir(sala);
}

function terminar(sala) {
  clearTimeout(sala.timer);
  sala.fase = 'fin';
  sala.giro = null;
  sala.pregunta = null;
  transmitir(sala);
}

// ───────────── Lo que ve cada jugador ─────────────

function vista(sala, yo) {
  const mostrarPregunta = sala.fase === 'pregunta' || sala.fase === 'resultado';
  return {
    ahora: Date.now(),
    codigo: sala.codigo,
    yo,
    fase: sala.fase,
    ronda: sala.ronda,
    totalRondas: RONDAS,
    turno: sala.turno,
    segundosPregunta: SEGUNDOS_PREGUNTA,
    categorias: sala.banco.map((c) => ({ nombre: c.nombre, color: c.color })),
    jugadores: sala.jugadores.map((j) => ({
      nombre: j.nombre,
      puntos: j.puntos,
      conectado: j.conexiones.size > 0,
      respondio: j.opcion !== null
    })),
    giro: sala.giro,
    finTiempo: sala.finTiempo,
    miOpcion: sala.jugadores[yo].opcion,
    // La respuesta correcta solo se envía cuando la pregunta ya terminó.
    pregunta: mostrarPregunta
      ? {
          categoria: sala.pregunta.categoria,
          color: sala.pregunta.color,
          texto: sala.pregunta.texto,
          opciones: sala.pregunta.opciones
        }
      : null,
    resultado: sala.fase === 'resultado' ? sala.resultado : null
  };
}

function transmitir(sala) {
  sala.jugadores.forEach((jugador, idx) => {
    if (jugador.conexiones.size === 0) return;
    const mensaje = `data: ${JSON.stringify(vista(sala, idx))}\n\n`;
    for (const res of jugador.conexiones) {
      try { res.write(mensaje); } catch (e) { /* conexión cerrada */ }
    }
  });
}

// ───────────── Servidor web ─────────────

function enviarJson(res, estado, cuerpo) {
  res.writeHead(estado, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(cuerpo));
}

function leerJson(req) {
  return new Promise((ok, fallo) => {
    let datos = '';
    req.on('data', (trozo) => {
      datos += trozo;
      if (datos.length > 10000) {
        req.destroy();
        fallo(new Error('Solicitud demasiado grande'));
      }
    });
    req.on('end', () => {
      try { ok(datos ? JSON.parse(datos) : {}); } catch (e) { fallo(new Error('JSON inválido')); }
    });
    req.on('error', fallo);
  });
}

function autenticar(datos) {
  const sala = salas.get(String(datos.codigo || '').trim().toUpperCase());
  const idx = sala ? sala.jugadores.findIndex((j) => j.id === datos.jugadorId) : -1;
  if (idx < 0) throw falla(404, 'La sala o el jugador no existe.');
  return { sala, idx };
}

async function manejarApi(req, res, accion) {
  let datos;
  try {
    datos = await leerJson(req);
  } catch (e) {
    return enviarJson(res, 400, { error: 'Solicitud inválida.' });
  }
  try {
    if (accion === 'crear') return enviarJson(res, 200, crearSala(datos));
    if (accion === 'unirse') return enviarJson(res, 200, unirseASala(datos));

    const { sala, idx } = autenticar(datos);
    sala.actividad = Date.now();
    if (accion === 'girar') {
      if (sala.fase !== 'girar') throw falla(409, 'Ahora no se puede girar la ruleta.');
      if (idx !== sala.turno) throw falla(403, 'No es tu turno de girar.');
      girar(sala);
    } else if (accion === 'responder') {
      responder(sala, idx, datos.opcion);
    } else if (accion === 'revancha') {
      if (sala.fase !== 'fin') throw falla(409, 'La partida todavía no termina.');
      empezarPartida(sala);
    } else {
      throw falla(404, 'Acción desconocida.');
    }
    return enviarJson(res, 200, { ok: true });
  } catch (e) {
    if (!e.estado) console.error(e);
    return enviarJson(res, e.estado || 400, { error: e.mensaje || 'Solicitud inválida.' });
  }
}

// Conexión en vivo (Server-Sent Events): el servidor "empuja" cada cambio.
function eventos(req, res, url) {
  const sala = salas.get((url.searchParams.get('codigo') || '').toUpperCase());
  const idx = sala ? sala.jugadores.findIndex((j) => j.id === url.searchParams.get('jugador')) : -1;
  if (idx < 0) {
    res.writeHead(404);
    return res.end();
  }
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no'
  });
  res.write('retry: 2000\n\n');
  const jugador = sala.jugadores[idx];
  jugador.conexiones.add(res);
  sala.actividad = Date.now();
  res.on('close', () => {
    jugador.conexiones.delete(res);
    sala.actividad = Date.now();
    transmitir(sala);
  });
  transmitir(sala);
}

const TIPOS = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

function estatico(req, res, ruta) {
  if (ruta === '/') ruta = '/index.html';
  let archivo;
  try {
    archivo = path.join(CARPETA_PUBLICA, decodeURIComponent(ruta));
  } catch (e) {
    res.writeHead(400);
    return res.end();
  }
  if (!archivo.startsWith(CARPETA_PUBLICA + path.sep)) {
    res.writeHead(403);
    return res.end();
  }
  fs.readFile(archivo, (err, contenido) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('No encontrado');
    }
    res.writeHead(200, {
      'Content-Type': TIPOS[path.extname(archivo)] || 'application/octet-stream',
      'Cache-Control': 'no-cache'
    });
    res.end(req.method === 'HEAD' ? undefined : contenido);
  });
}

const servidor = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (req.method === 'GET' && url.pathname === '/api/eventos') return eventos(req, res, url);
    if (req.method === 'POST' && url.pathname.startsWith('/api/')) {
      return await manejarApi(req, res, url.pathname.slice(5));
    }
    if (req.method === 'GET' || req.method === 'HEAD') return estatico(req, res, url.pathname);
    res.writeHead(405);
    res.end();
  } catch (e) {
    console.error(e);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
});

// Cada 20 segundos: mantiene vivas las conexiones y borra salas abandonadas.
setInterval(() => {
  const ahora = Date.now();
  for (const [codigo, sala] of salas) {
    let conectados = 0;
    for (const j of sala.jugadores) {
      for (const res of j.conexiones) {
        try { res.write(': ping\n\n'); } catch (e) { /* cerrada */ }
        conectados += 1;
      }
    }
    if (conectados === 0 && ahora - sala.actividad > 30 * 60 * 1000) {
      clearTimeout(sala.timer);
      salas.delete(codigo);
    }
  }
}, 20000);

servidor.listen(PUERTO, '0.0.0.0', () => {
  console.log('\n  Duelo de Saberes está listo.\n');
  console.log(`  En este computador:  http://localhost:${PUERTO}`);
  for (const lista of Object.values(os.networkInterfaces())) {
    for (const i of lista || []) {
      if (i.family === 'IPv4' && !i.internal) console.log(`  En tu red (Wi-Fi):   http://${i.address}:${PUERTO}`);
    }
  }
  console.log('\n  Para detenerlo, presiona Ctrl + C.\n');
});

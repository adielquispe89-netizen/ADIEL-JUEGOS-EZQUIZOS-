'use strict';

/*
  DUELO DE SABERES · cliente (lo que se ve en el navegador)
  El servidor (server.js) decide todo: este archivo solo dibuja lo que recibe
  y envía las acciones del jugador (girar, responder).
*/

const $ = (id) => document.getElementById(id);
const PANTALLAS = ['inicio', 'espera', 'juego', 'fin'];
const LETRAS = ['A', 'B', 'C', 'D'];
const reducirMovimiento = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

let sesion = null;          // { codigo, jugadorId }
let fuente = null;          // conexión en vivo con el servidor (EventSource)
let estado = null;          // último estado recibido
let desfaseReloj = 0;       // diferencia entre el reloj del servidor y el de este equipo
let rotacion = 0;           // ángulo actual de la ruleta, en radianes
let animacion = null;       // animación de giro en curso
let giroAnimado = null;     // identifica el giro que ya se animó
let preguntaMostrada = null;
let temporizadorAviso = null;

const ahora = () => Date.now() + desfaseReloj;

// ───────────── Utilidades ─────────────

function guardarSesion() {
  try { sessionStorage.setItem('duelo-sesion', JSON.stringify(sesion)); } catch (e) { /* sin almacenamiento */ }
}
function leerSesion() {
  try { return JSON.parse(sessionStorage.getItem('duelo-sesion')); } catch (e) { return null; }
}
function borrarSesion() {
  try { sessionStorage.removeItem('duelo-sesion'); } catch (e) { /* sin almacenamiento */ }
}

function mostrarPantalla(nombre) {
  PANTALLAS.forEach((p) => { $('pantalla-' + p).hidden = p !== nombre; });
}

function mostrarAviso(texto, ms) {
  clearTimeout(temporizadorAviso);
  const aviso = $('aviso');
  aviso.textContent = texto;
  aviso.hidden = false;
  if (ms) temporizadorAviso = setTimeout(() => { aviso.hidden = true; }, ms);
}
function ocultarAviso() {
  clearTimeout(temporizadorAviso);
  $('aviso').hidden = true;
}

function mostrarErrorInicio(texto) {
  const caja = $('error-inicio');
  caja.textContent = texto;
  caja.hidden = !texto;
}

async function api(accion, datos) {
  let respuesta;
  try {
    respuesta = await fetch('/api/' + accion, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(datos || {})
    });
  } catch (e) {
    throw new Error('No hay conexión con el servidor.');
  }
  let cuerpo = {};
  try { cuerpo = await respuesta.json(); } catch (e) { /* sin cuerpo */ }
  if (!respuesta.ok) throw new Error(cuerpo.error || 'No se pudo completar la acción.');
  return cuerpo;
}

// ───────────── Inicio: crear o unirse a una sala ─────────────

async function entrar(accion, datos) {
  mostrarErrorInicio('');
  $('btn-crear').disabled = true;
  $('btn-unirse').disabled = true;
  try {
    const r = await api(accion, datos);
    sesion = { codigo: r.codigo, jugadorId: r.jugadorId };
    guardarSesion();
    conectar();
  } catch (e) {
    mostrarErrorInicio(e.message);
  } finally {
    $('btn-crear').disabled = false;
    $('btn-unirse').disabled = false;
  }
}

function crearSala() {
  const nombre = $('nombre').value.trim();
  if (!nombre) return mostrarErrorInicio('Escribe tu nombre para empezar.');
  entrar('crear', { nombre });
}

function unirseASala() {
  const nombre = $('nombre').value.trim();
  const codigo = $('codigo').value.trim().toUpperCase();
  if (!nombre) return mostrarErrorInicio('Escribe tu nombre para empezar.');
  if (codigo.length !== 4) return mostrarErrorInicio('El código de la sala tiene 4 letras.');
  entrar('unirse', { nombre, codigo });
}

function copiarEnlace() {
  const campo = $('enlace');
  campo.select();
  if (navigator.clipboard) {
    navigator.clipboard.writeText(campo.value).then(() => mostrarAviso('Enlace copiado', 1800), () => {});
  }
}

function salir() {
  borrarSesion();
  cerrarFuente();
  location.href = location.pathname;
}

// ───────────── Conexión en vivo ─────────────

function cerrarFuente() {
  if (fuente) { fuente.close(); fuente = null; }
}

function conectar() {
  cerrarFuente();
  const url = '/api/eventos?codigo=' + encodeURIComponent(sesion.codigo) +
    '&jugador=' + encodeURIComponent(sesion.jugadorId);
  fuente = new EventSource(url);
  fuente.onmessage = (ev) => {
    desfaseReloj = 0;
    const nuevo = JSON.parse(ev.data);
    desfaseReloj = nuevo.ahora - Date.now();
    estado = nuevo;
    ocultarAviso();
    render();
  };
  fuente.onerror = () => {
    if (fuente && fuente.readyState === EventSource.CLOSED) {
      borrarSesion();
      cerrarFuente();
      estado = null;
      $('etiqueta-sala').hidden = true;
      mostrarPantalla('inicio');
      mostrarErrorInicio('Esa sala ya no existe. Crea una nueva o escribe otro código.');
      ocultarAviso();
    } else {
      mostrarAviso('Reconectando…');
    }
  };
}

// ───────────── Dibujar según la fase del juego ─────────────

function render() {
  const e = estado;
  $('etiqueta-sala').hidden = false;
  $('codigo-sala').textContent = e.codigo;
  if (e.fase === 'espera') return renderEspera();
  if (e.fase === 'fin') return renderFin();
  mostrarPantalla('juego');
  renderMarcador();
  if (e.fase === 'girar' || e.fase === 'girando') renderRuleta();
  else renderPregunta();
}

function renderEspera() {
  mostrarPantalla('espera');
  $('codigo-grande').textContent = estado.codigo;
  $('enlace').value = location.origin + '/?sala=' + estado.codigo;
}

function renderMarcador() {
  const e = estado;
  e.jugadores.forEach((j, i) => {
    const caja = $('jugador-' + i);
    caja.querySelector('.jugador-nombre').textContent = j.nombre + (i === e.yo ? ' (tú)' : '');
    caja.querySelector('.jugador-puntos').textContent = j.puntos;
    let texto = '';
    if (!j.conectado) texto = 'Desconectado';
    else if (e.fase === 'pregunta' && j.respondio) texto = 'Ya respondió';
    else if (e.fase === 'girar' && e.turno === i) texto = 'Le toca girar';
    caja.querySelector('.jugador-estado').textContent = texto;
    caja.classList.toggle('turno', e.fase === 'girar' && e.turno === i);
  });
  $('info-ronda').textContent = 'Ronda ' + Math.min(e.ronda, e.totalRondas) + ' de ' + e.totalRondas;
}

// ───────────── Ruleta ───────────────

function renderRuleta() {
  const e = estado;
  $('zona-ruleta').hidden = false;
  $('zona-pregunta').hidden = true;
  preguntaMostrada = null;
  const btn = $('btn-girar');
  if (e.fase === 'girar') {
    const miTurno = e.turno === e.yo;
    btn.hidden = !miTurno;
    btn.disabled = false;
    $('mensaje-ruleta').textContent = miTurno
      ? 'Es tu turno: ¡gira la ruleta!'
      : e.jugadores[e.turno].nombre + ' va a girar la ruleta…';
    if (!animacion) dibujarRuleta();
  } else {
    btn.hidden = true;
    if (giroAnimado !== e.giro.inicio) {
      giroAnimado = e.giro.inicio;
      iniciarGiro(e.giro);
    }
    $('mensaje-ruleta').textContent = textoDelGiro();
  }
}

function textoDelGiro() {
  if (animacion) return '¡Girando…!';
  return '¡Salió ' + estado.categorias[estado.giro.indice].nombre + '!';
}

function normalizar(angulo) {
  const vuelta = 2 * Math.PI;
  return ((angulo % vuelta) + vuelta) % vuelta;
}

function iniciarGiro(giro) {
  const n = estado.categorias.length;
  const segmento = (2 * Math.PI) / n;
  const destino = (giro.indice + giro.desfase) * segmento;   // punto del gajo donde debe quedar el puntero
  const actual = normalizar(rotacion);
  const falta = normalizar(-destino - actual);
  animacion = {
    desde: actual,
    hasta: actual + giro.vueltas * 2 * Math.PI + falta,
    inicio: giro.inicio,
    duracion: reducirMovimiento ? 1200 : giro.duracion
  };
  requestAnimationFrame(pasoAnimacion);
}

function pasoAnimacion() {
  if (!animacion) return;
  const t = Math.min(1, Math.max(0, (ahora() - animacion.inicio) / animacion.duracion));
  const suave = 1 - Math.pow(1 - t, 4);   // empieza rápido y frena poco a poco
  rotacion = animacion.desde + (animacion.hasta - animacion.desde) * suave;
  dibujarRuleta();
  if (t < 1) {
    requestAnimationFrame(pasoAnimacion);
  } else {
    animacion = null;
    if (estado && estado.fase === 'girando') $('mensaje-ruleta').textContent = textoDelGiro();
  }
}

function dibujarRuleta() {
  if (!estado) return;
  const canvas = $('ruleta');
  const ctx = canvas.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  const lado = 340;
  if (canvas.width !== lado * dpr) {
    canvas.width = lado * dpr;
    canvas.height = lado * dpr;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, lado, lado);

  const categorias = estado.categorias;
  const segmento = (2 * Math.PI) / categorias.length;
  const centro = lado / 2;
  const radio = centro - 6;

  ctx.save();
  ctx.translate(centro, centro);
  ctx.rotate(rotacion);
  categorias.forEach((cat, i) => {
    const inicio = i * segmento - Math.PI / 2;   // el gajo 0 empieza arriba y avanza hacia la derecha
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, radio, inicio, inicio + segmento);
    ctx.closePath();
    ctx.fillStyle = cat.color;
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#f3f0e6';
    ctx.stroke();

    ctx.save();
    ctx.rotate(inicio + segmento / 2);
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#172e29';
    ctx.font = '800 17px Nunito, system-ui, sans-serif';
    ctx.fillText(cat.nombre, radio - 16, 0, radio - 56);
    ctx.restore();
  });

  ctx.beginPath();
  ctx.arc(0, 0, radio, 0, 2 * Math.PI);
  ctx.lineWidth = 6;
  ctx.strokeStyle = '#b98a52';
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(0, 0, 24, 0, 2 * Math.PI);
  ctx.fillStyle = '#f3f0e6';
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#b98a52';
  ctx.stroke();
  ctx.restore();
}

function girar() {
  $('btn-girar').disabled = true;
  api('girar', sesion).catch((e) => {
    $('btn-girar').disabled = false;
    mostrarAviso(e.message, 3000);
  });
}

// ───────────── Pregunta ─────────────

function construirPregunta(p) {
  const etiqueta = $('etiqueta-categoria');
  etiqueta.textContent = p.categoria;
  etiqueta.style.background = p.color;
  $('texto-pregunta').textContent = p.texto;
  const cont = $('opciones');
  cont.replaceChildren();
  p.opciones.forEach((texto, i) => {
    const boton = document.createElement('button');
    boton.type = 'button';
    boton.className = 'opcion';
    const letra = document.createElement('span');
    letra.className = 'letra';
    letra.textContent = LETRAS[i];
    const contenido = document.createElement('span');
    contenido.textContent = texto;
    const marca = document.createElement('span');
    marca.className = 'marca';
    marca.setAttribute('aria-hidden', 'true');
    boton.append(letra, contenido, marca);
    boton.addEventListener('click', () => responder(i));
    cont.append(boton);
  });
}

function renderPregunta() {
  const e = estado;
  $('zona-ruleta').hidden = true;
  $('zona-pregunta').hidden = false;
  if (preguntaMostrada !== e.ronda) {
    construirPregunta(e.pregunta);
    preguntaMostrada = e.ronda;
  }
  const enResultado = e.fase === 'resultado';
  Array.from($('opciones').children).forEach((boton, i) => {
    const marca = boton.querySelector('.marca');
    boton.disabled = enResultado || e.miOpcion !== null;
    boton.classList.remove('elegida', 'correcta', 'incorrecta', 'atenuada');
    marca.textContent = '';
    if (!enResultado) {
      if (e.miOpcion === i) boton.classList.add('elegida');
      return;
    }
    if (i === e.resultado.correcta) {
      boton.classList.add('correcta');
      marca.textContent = '✓';
    } else if (e.resultado.respuestas[e.yo].opcion === i) {
      boton.classList.add('incorrecta');
      marca.textContent = '✗';
    } else {
      boton.classList.add('atenuada');
    }
  });

  const rival = e.jugadores[1 - e.yo];
  const mensaje = $('mensaje-pregunta');
  if (enResultado) {
    mensaje.textContent = '';
    $('barra-tiempo').style.width = '0%';
    $('tiempo-texto').textContent = '';
    renderResultado();
  } else {
    $('resultado').hidden = true;
    mensaje.textContent = e.miOpcion !== null && !rival.respondio
      ? 'Respuesta enviada. Esperando a ' + rival.nombre + '…'
      : '';
  }
}

function renderResultado() {
  const e = estado;
  $('resultado').hidden = false;
  const lista = $('lista-puntos');
  lista.replaceChildren();
  e.jugadores.forEach((j, i) => {
    const r = e.resultado.respuestas[i];
    const eleccion = r.opcion === null ? 'no respondió' : 'eligió ' + LETRAS[r.opcion];
    const li = document.createElement('li');
    li.textContent = (r.acierto ? '✓ ' : '✗ ') + j.nombre + ' ' + eleccion + ': +' + r.puntos + ' puntos';
    lista.append(li);
  });
  $('explicacion').textContent = e.resultado.explicacion;
  $('explicacion').hidden = !e.resultado.explicacion;
}

function responder(i) {
  if (!estado || estado.fase !== 'pregunta' || estado.miOpcion !== null) return;
  estado.miOpcion = i;       // se marca al instante, sin esperar al servidor
  renderPregunta();
  api('responder', { codigo: sesion.codigo, jugadorId: sesion.jugadorId, opcion: i })
    .catch((e) => mostrarAviso(e.message, 3000));
}

// Barra y cuenta regresiva de la pregunta
setInterval(() => {
  if (!estado || estado.fase !== 'pregunta') return;
  const total = estado.segundosPregunta * 1000;
  const resta = Math.max(0, estado.finTiempo - ahora());
  const barra = $('barra-tiempo');
  barra.style.width = (100 * resta / total) + '%';
  barra.classList.toggle('poco', resta < 5000);
  $('tiempo-texto').textContent = Math.ceil(resta / 1000) + ' s';
}, 100);

// ───────────── Final ─────────────

function renderFin() {
  const e = estado;
  mostrarPantalla('fin');
  const mios = e.jugadores[e.yo].puntos;
  const rival = e.jugadores[1 - e.yo];
  $('titulo-fin').textContent = mios > rival.puntos
    ? '¡Ganaste!'
    : mios < rival.puntos ? 'Ganó ' + rival.nombre : '¡Empate!';
  const lista = $('puntos-finales');
  lista.replaceChildren();
  e.jugadores.forEach((j, i) => {
    const li = document.createElement('li');
    li.textContent = j.nombre + (i === e.yo ? ' (tú)' : '') + ': ' + j.puntos + ' puntos';
    lista.append(li);
  });
}

// ───────────── Arranque ─────────────

$('btn-crear').addEventListener('click', crearSala);
$('btn-unirse').addEventListener('click', unirseASala);
$('form-inicio').addEventListener('submit', (ev) => {
  ev.preventDefault();
  if ($('codigo').value.trim()) unirseASala(); else crearSala();
});
$('codigo').addEventListener('input', (ev) => {
  ev.target.value = ev.target.value.toUpperCase().replace(/[^A-Z]/g, '');
});
$('btn-copiar').addEventListener('click', copiarEnlace);
$('btn-girar').addEventListener('click', girar);
$('btn-revancha').addEventListener('click', () => {
  api('revancha', sesion).catch((e) => mostrarAviso(e.message, 3000));
});
$('btn-salir').addEventListener('click', salir);

(function iniciar() {
  const params = new URLSearchParams(location.search);
  const salaEnlace = (params.get('sala') || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
  if (salaEnlace) $('codigo').value = salaEnlace;

  const guardada = leerSesion();
  const sirve = guardada && guardada.codigo && guardada.jugadorId &&
    (!salaEnlace || salaEnlace === guardada.codigo);   // un enlace nuevo gana sobre una sala vieja
  mostrarPantalla('inicio');
  if (sirve) {
    sesion = guardada;
    mostrarAviso('Reconectando a tu sala…');
    conectar();
  }
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(dibujarRuleta);
})();

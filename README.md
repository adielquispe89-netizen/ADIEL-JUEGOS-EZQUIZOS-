# Duelo de Saberes

Juego educativo de preguntas para **2 jugadores por internet**, con una **ruleta** que elige la categoría de cada ronda.

Cada ronda, un jugador gira la ruleta (se turnan). Sale una categoría y los dos responden la misma pregunta. Se ganan 10 puntos por acertar, más hasta 5 puntos extra por responder rápido. Después de 10 rondas gana quien tenga más puntos.

Categorías: Matemáticas, Ciencias, Historia, Geografía, Perú, Lengua, Cultura y Bolivia.

## Cómo abrirlo en Visual Studio Code

1. Instala [Node.js](https://nodejs.org) (versión 18 o más nueva). No hay que instalar nada más.
2. Descomprime la carpeta `duelo-de-saberes` y ábrela en VS Code (**Archivo → Abrir carpeta**).
3. Abre la terminal de VS Code (**Terminal → Nueva terminal**) y escribe:

   ```
   node server.js
   ```

4. Abre `http://localhost:3000` en el navegador.

Para que el servidor se reinicie solo cuando guardas cambios en `server.js`, usa `node --watch server.js`.

## Cómo jugar con otra persona

1. El primer jugador escribe su nombre y pulsa **Crear sala nueva**. Aparece un código de 4 letras y un enlace.
2. El segundo jugador abre el enlace (o entra a la página y escribe el código) y pulsa **Unirme**.

Para que la otra persona pueda entrar, tiene que poder llegar a tu servidor:

- **Misma red Wi-Fi:** al iniciar, la terminal muestra una dirección como `http://192.168.x.x:3000`. Compártela.
- **Por internet desde tu computador:** en VS Code abre el panel **Puertos**, reenvía el puerto 3000 y ponlo como público. VS Code te da un enlace que puedes compartir. También sirve una herramienta como ngrok.
- **Publicarlo para siempre:** sube la carpeta a un servicio que ejecute Node.js (por ejemplo Render o Railway). El servidor lee el puerto de la variable `PORT`, así que funciona sin cambios.

## Qué puedes modificar

| Quiero cambiar… | Archivo |
| --- | --- |
| Las preguntas, o agregar categorías | `preguntas.json` |
| Número de rondas, tiempos y puntos | Parte de arriba de `server.js` |
| Colores y tipografías | Parte de arriba de `public/estilos.css` |
| Textos de la pantalla | `public/index.html` y `public/juego.js` |
| La ruleta | Funciones `iniciarGiro` y `dibujarRuleta` en `public/juego.js` |

### Agregar preguntas

Abre `preguntas.json`. Cada categoría es un gajo de la ruleta. Una pregunta se escribe así:

```json
{
  "pregunta": "¿Cuál es la capital del Perú?",
  "correcta": "Lima",
  "incorrectas": ["Cusco", "Arequipa", "Trujillo"],
  "explicacion": "Está en la costa del océano Pacífico."
}
```

- Siempre van **3 respuestas incorrectas**. El orden de las 4 opciones se mezcla solo.
- `explicacion` es opcional: aparece después de cada pregunta.
- Para una categoría nueva, copia un bloque completo de categoría y cambia el `nombre`, el `color` y las preguntas. La ruleta se ajusta sola. Con más de 10 categorías los nombres quedan apretados.
- Guarda el archivo y empieza una partida nueva. No hace falta reiniciar el servidor. Si el archivo tiene un error, la terminal lo avisa y se usa la última versión buena.

## Cómo está hecho

```
duelo-de-saberes/
├── server.js          Servidor: salas, turnos, puntos y tiempos (solo módulos de Node.js)
├── preguntas.json     Categorías y preguntas
├── package.json
└── public/
    ├── index.html     Pantallas del juego
    ├── estilos.css    Diseño
    └── juego.js       Dibuja la ruleta y habla con el servidor
```

El servidor decide todo (qué categoría sale, cuándo termina el tiempo, quién gana), así que ningún jugador puede hacer trampa desde el navegador. Los cambios llegan en vivo a los dos jugadores con Server-Sent Events.

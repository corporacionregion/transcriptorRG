# Transcriptor de audio · Corporación Región

Página web que transcribe audios con Whisper **dentro del navegador**. El audio no se envía a ningún servidor: se procesa en el computador de quien lo usa.

## Qué incluye
- Subir varios audios (arrastrar y soltar) o grabar con el micrófono; cola de procesamiento y descarga conjunta en .zip.
- Modelos Tiny, Base y Small; motor ligero (CPU) o rápido (WebGPU); precarga del modelo y progreso real de la descarga.
- Reproductor sincronizado con la forma de onda: clic en una frase para ir a ese momento.
- Editor del texto con deshacer/rehacer, buscar y reemplazar, diccionario propio y vista por frases o párrafos.
- Separar hablantes (experimental, hasta 20 min) con nombres editables.
- Detector de datos sensibles (teléfonos, correos, documentos, direcciones, nombres) con ocultación en un clic.
- Estadísticas: palabras, ritmo, silencios, quién habla, temas a lo largo del audio, nube de palabras y uso personal.
- Historial local opcional (solo texto, nunca audio) con búsqueda y etiquetas.
- Exportar a TXT, Word, PDF (diálogo de impresión), Markdown, SRT y VTT.
- Tema claro/oscuro, alto contraste, tamaño de letra, animaciones opcionales, interfaz en español e inglés.

## Estructura
- `index.html`, `css/styles.css`: interfaz.
- `js/main.js`: lógica de la interfaz. `js/worker.js`: modelo (corre fuera del hilo principal).
- `js/analysis.js`: funciones puras (estadísticas, datos sensibles, diccionario…), con pruebas en `tests/`.
- `js/store.js`, `js/exporters.js`, `js/audio.js`, `js/i18n.js`.

## Pruebas del módulo de análisis
```
node tests/analysis.test.mjs
```

## Nota
La página usa módulos de JavaScript: debe abrirse desde su enlace publicado (o un servidor local), no con doble clic sobre `index.html`.

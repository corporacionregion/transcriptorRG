# Transcriptor de audio · Corporación Región

Página web que transcribe audios con Whisper **dentro del navegador**. El audio no se envía a ningún servidor: se procesa en el computador de quien lo usa.

## Qué incluye
- Subir varios audios (arrastrar y soltar) o grabar con el micrófono; cola de procesamiento y descarga conjunta en .zip.
- Modelos Tiny, Base y Small; motor ligero (CPU) o rápido (WebGPU); precarga del modelo y progreso real de la descarga.
- Reproductor sincronizado con la forma de onda: clic en una frase para ir a ese momento.
- Editor del texto con deshacer/rehacer, buscar y reemplazar, diccionario propio y vista por frases o párrafos.
- Separar hablantes (experimental, hasta 20 min) con nombres editables.
- Detector de datos sensibles (teléfonos, correos, documentos, direcciones, nombres) con ocultación en un clic.
- Flujo simple: sueltas el audio y la transcripción empieza sola, con una colmena de abejas que se llena al ritmo del avance y las últimas frases debajo. Al terminar aparecen solo las herramientas de un audio ya transcrito y un botón «Nuevo audio».
- Historial local opcional (solo texto, nunca audio) con búsqueda y etiquetas.
- Asistente de exportación en 3 pasos (¿qué necesitas? → detalles → formato): transcripción, ficha de extractos, informe de hallazgos, acta, entrevista, testimonio con consentimiento y subtítulos. Formatos: Word, PDF, TXT, Markdown, SRT y VTT. Sin CSV.
- Espacio de trabajo en paneles: onda fija arriba, texto al centro y panel lateral (notas, extractos, datos sensibles, resumen) que se redimensiona y se oculta; modo enfoque a pantalla completa.
- Marcadores sobre la onda (Alt+M o doble clic) y notas por frase.
- Modo corrección (Alt+K): bucle por frase, retroceso al reanudar, avance con una tecla y progreso de frases revisadas.
- Extractos por frase completa: la selección se ajusta a los límites de la frase (doble clic selecciona la frase), los trozos contiguos se unen en un texto continuo, se puede ver el contexto y hay sugerencias automáticas por tipo (cita, hecho verificable, compromiso, denuncia) que se aceptan una a una o todas. Alimentan la ficha de extractos y el informe de hallazgos.
- Seudonimización consistente (Persona A, B…) con tabla de equivalencias que se descarga y nunca se guarda en el navegador.
- Diccionario del equipo (importar, exportar, y `diccionario-equipo.txt` público de esta página) y copias de seguridad en un archivo.
- Documentos institucionales (acta, entrevista, testimonio con consentimiento) en Word o PDF, con logo y encabezado de la Corporación.
- Estilo neobrutalista con íconos Tabler (MIT) y fuentes Space Grotesk, DM Sans y Space Mono (OFL), todo alojado en la propia página (sin servidores de terceros).
- Logo de Corporación Región tomado del manual de marca 2025 (`img/`), usado sin bordes ni sombras, como exige el manual.
- Colmena en 3D mientras se transcribe: abejas traen el texto de cada tramo y la celda sube según cuánto se habló (canvas 2D; se detiene sola cuando no hay movimiento).
- En escritorio (desde 1024×640) la página encaja en la ventana sin desplazamiento; en pantallas menores se desplaza normalmente.
- Tema claro/oscuro, alto contraste, tamaño de letra, animaciones opcionales, interfaz en español e inglés.

## Estructura
- `index.html`, `css/styles.css`: interfaz.
- `js/main.js`: lógica de la interfaz. `js/worker.js`: modelo (corre fuera del hilo principal).
- `js/analysis.js`: funciones puras (datos sensibles, diccionario…), con pruebas en `tests/`.
- `js/features.js`: paneles, marcadores, corrección, extractos, seudonimización, respaldo y plantillas. `js/extras.js` y `js/templates.js`: su lógica pura, con pruebas.
- `js/colmena.js`: colmena 3D con abejas. `js/huella.js`: huella del audio (SVG). `js/icons.js`: íconos.
- `js/store.js`, `js/exporters.js`, `js/audio.js`, `js/i18n.js`.
- `diccionario-equipo.txt`: diccionario compartido (es público: sin nombres de personas ni datos sensibles).

## Pruebas
```
node tests/analysis.test.mjs
node tests/extras.test.mjs
```

## Nota
La página usa módulos de JavaScript: debe abrirse desde su enlace publicado (o un servidor local), no con doble clic sobre `index.html`.

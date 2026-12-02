// Íconos de línea (Tabler, licencia MIT) desde el sprite que va dentro de index.html.
const NS = 'http://www.w3.org/2000/svg';
export function icon(name, cls = 'i') {
  const s = document.createElementNS(NS, 'svg');
  s.setAttribute('class', cls);
  s.setAttribute('aria-hidden', 'true');
  const u = document.createElementNS(NS, 'use');
  u.setAttribute('href', `#i-${name}`);
  s.append(u);
  return s;
}
// Cambia el ícono de un botón sin tocar su texto.
export function setIcon(el, name) {
  const u = el?.querySelector('svg.i use');
  if (u) u.setAttribute('href', `#i-${name}`);
}

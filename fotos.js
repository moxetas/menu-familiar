'use strict';

// ---------- Fotos de las recetas ----------
// Cada foto se guarda reducida (JPEG) en el propio móvil, en IndexedDB, porque no cabe en el
// almacenamiento normal. Si la familia comparte, se sube CIFRADA a Firebase en
// /familias/<código>/fotos/<id>, fuera de lo que se sincroniza siempre: los demás móviles
// solo la descargan cuando abren esa receta. En el plato solo se guarda la lista de ids (dish.fotos).

const Fotos = (() => {
  const DB = 'menu-familiar-fotos';
  const PEND = 'menu-familiar-fotos-subir';   // ids que faltan por subir a la familia
  const MAX_W = 1080, MAX_H = 2400, CALIDAD = 0.72;
  let dbp = null;

  function db() {
    dbp ||= new Promise((ok, ko) => {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore('fotos');
      r.onsuccess = () => ok(r.result);
      r.onerror = () => ko(r.error);
    });
    return dbp;
  }
  async function tx(mode, fn) {
    const d = await db();
    return new Promise((ok, ko) => {
      const t = d.transaction('fotos', mode);
      const req = fn(t.objectStore('fotos'));
      t.oncomplete = () => ok(req?.result);
      t.onerror = () => ko(t.error);
    });
  }
  const leer = (id) => tx('readonly', (s) => s.get(id));
  const escribir = (id, blob) => tx('readwrite', (s) => s.put(blob, id));
  const quitar = (id) => tx('readwrite', (s) => s.delete(id));

  const pendientes = () => { try { return JSON.parse(localStorage.getItem(PEND)) || []; } catch (e) { return []; } };
  const guardarPend = (l) => { try { localStorage.setItem(PEND, JSON.stringify([...new Set(l)])); } catch (e) { /* nada */ } };

  const nuevoId = () => 'f' + Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('');

  // Reduce la foto para que ocupe poco y se siga leyendo bien (una captura queda en unos 300 KB)
  async function reducir(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = ko; i.src = url; });
      const k = Math.min(1, MAX_W / img.naturalWidth, MAX_H / img.naturalHeight);
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      const g = c.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
      g.drawImage(img, 0, 0, c.width, c.height);
      return await new Promise((ok) => c.toBlob(ok, 'image/jpeg', CALIDAD));
    } finally { URL.revokeObjectURL(url); }
  }

  const aTexto = (blob) => new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(blob); });
  const aBlob = async (dataUrl) => (await fetch(dataUrl)).blob();

  // Guarda una foto ya reducida y la deja para subir. Devuelve su id.
  async function guardar(blob) {
    const id = nuevoId();
    await escribir(id, blob);
    guardarPend([...pendientes(), id]);
    sincronizar();
    return id;
  }

  // Sube a la familia lo que falte (cuando haya familia y conexión)
  let subiendo = false;
  async function sincronizar() {
    if (subiendo || !Familia.active || !navigator.onLine) return;
    subiendo = true;
    try {
      for (const id of pendientes()) {
        const blob = await leer(id).catch(() => null);
        if (blob) await Familia.raw(`fotos/${id}`, 'PUT', await Familia.seal(await aTexto(blob)));
        guardarPend(pendientes().filter((x) => x !== id));
      }
    } catch (e) { /* se reintenta más tarde */ }
    subiendo = false;
  }

  // La foto como Blob: del móvil o, si no está, de la familia (y se queda guardada)
  const bajando = new Map();
  async function obtener(id) {
    const local = await leer(id).catch(() => null);
    if (local) return local;
    if (!Familia.active) return null;
    if (!bajando.has(id)) {
      bajando.set(id, (async () => {
        try {
          const sellado = await Familia.raw(`fotos/${id}`);
          const dataUrl = sellado && await Familia.unseal(sellado);
          if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) return null;
          const blob = await aBlob(dataUrl);
          await escribir(id, blob).catch(() => {});
          return blob;
        } catch (e) { return null; } finally { bajando.delete(id); }
      })());
    }
    return bajando.get(id);
  }

  async function borrar(id) {
    await quitar(id).catch(() => {});
    const pend = pendientes();
    if (pend.includes(id)) { guardarPend(pend.filter((x) => x !== id)); return; }
    if (Familia.active) Familia.raw(`fotos/${id}`, 'DELETE').catch(() => {});
  }

  // Miniaturas dentro de un contenedor: <div data-fotos="id1 id2">
  const urls = new Map();
  async function pintar(root) {
    for (const box of root.querySelectorAll('[data-foto-id]')) {
      const id = box.dataset.fotoId;
      if (box.dataset.pintada) continue;
      box.dataset.pintada = '1';
      let url = urls.get(id);
      if (!url) {
        const blob = await obtener(id);
        if (!blob) { box.classList.add('sin-foto'); box.innerHTML = `<span class="muted small">${T('Foto no disponible')}</span>`; continue; }
        url = URL.createObjectURL(blob); urls.set(id, url);
      }
      box.innerHTML = `<img src="${url}" alt="${T('Foto de la receta')}">`;
      box.onclick = () => ver(id);
    }
  }

  // A pantalla completa. Tocar = ampliar o ajustar a la pantalla.
  function ver(id) {
    const url = urls.get(id);
    if (!url) return;
    const v = document.createElement('div');
    v.className = 'visor';
    v.innerHTML = `<button type="button" class="close visor-cerrar" aria-label="${T('Cerrar')}">✕</button><div class="visor-scroll"><img src="${url}" alt="${T('Foto de la receta')}"></div><p class="visor-ayuda">${T('Toca la foto para ampliarla')}</p>`;
    document.body.appendChild(v);
    const img = v.querySelector('img');
    img.onclick = () => v.classList.toggle('grande');
    const cerrar = () => { v.remove(); window.removeEventListener('popstate', cerrar); };
    v.querySelector('.visor-cerrar').onclick = cerrar;
    window.addEventListener('keydown', function esc(e) { if (e.key === 'Escape') { cerrar(); window.removeEventListener('keydown', esc); } });
  }

  window.addEventListener('online', sincronizar);
  setTimeout(sincronizar, 4000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') sincronizar(); });

  return { reducir, guardar, obtener, borrar, pintar, ver, sincronizar, pendientes };
})();

// HTML de las fotos de un plato (se rellenan luego con Fotos.pintar)
function fotosDe(dish, borrable) {
  const ids = dish?.fotos || [];
  if (!ids.length) return '';
  return `<div class="receta-fotos">${ids.map((id) => `<div class="receta-foto-box">
    <div class="receta-foto" data-foto-id="${esc(id)}"><span class="muted small">${T('Cargando la foto…')}</span></div>
    ${borrable ? `<button type="button" class="foto-quitar" data-quitar-foto="${esc(id)}" aria-label="${T('Quitar la foto')}">✕</button>` : ''}
  </div>`).join('')}</div>`;
}

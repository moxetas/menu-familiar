'use strict';

// ---------- Receta desde foto, papel, captura, web o texto ----------
// 1) Se eligen las fotos (se guardan con la receta) o se pega el enlace de una web.
// 2) La app las pasa, con unas instrucciones, a la app de IA de cada uno (ChatGPT, Gemini, Claude…).
// 3) Se pega aquí su respuesta, o directamente el texto de una receta: la app la lee sola.
// La app no envía nada a ningún sitio: la foto solo la ve la IA que cada uno elija.

const TIPOS_IA = 'pescado, carne (ternera), cerdo, cordero, conejo, ave (pollo o pavo), verdura, legumbres, pasta (pasta o arroz), huevos, otros';

function promptReceta(url, hayFotos) {
  const fuente = url && hayFotos ? `de las fotos adjuntas y de este enlace: ${url}`
    : url ? `de este enlace: ${url}` : 'de la foto o captura adjunta (si hay varias, son la misma receta)';
  return `Lee la receta ${fuente} y devuélveme SOLO un bloque de código JSON, sin explicaciones, con esta forma:

{"nombre":"Asado de cordero","tipo":"cordero","personas":4,"tiempo":"2 h","ingredientes":["1,5 kg pierna de cordero","4 patatas","3 dientes ajo","100 ml vino blanco","2 cdas aceite de oliva","sal"],"pasos":["Precalienta el horno a 180 °C.","Unta el cordero con ajo y aceite."]}

Reglas:
- "tipo": uno de: ${TIPOS_IA}.
- "ingredientes": uno por elemento, empezando por la cantidad en g, kg, ml, l, cdas (cucharadas), cdta (cucharaditas), dientes o unidades ("2 cebollas"). Pasa tazas y vasos a g o ml. Sin cantidad si es al gusto ("sal").
- "personas": para cuántas personas es la receta tal como viene (si no lo dice, 4). No cambies las cantidades.
- "pasos": la preparación, un paso por elemento, en frases cortas.
- "tiempo": el tiempo total si lo dice (vacío si no).
- Si hay varias recetas, devuelve solo la principal.` + (IDIOMA && IDIOMA !== 'es' ? `
- Write all the texts in ${IDIOMAS[IDIOMA].nombre}, but keep the JSON keys and the "tipo" values exactly as shown.` : '');
}

// ---------- Leer la respuesta ----------

const CATS_VALIDAS = () => CATEGORIAS.map((c) => c.id);
const ALIAS_TIPO = { ternera: 'carne', vacuno: 'carne', pollo: 'ave', pavo: 'ave', arroz: 'pasta', huevo: 'huevos', legumbre: 'legumbres', verduras: 'verdura', marisco: 'pescado' };

// Quita viñetas, emojis y numeraciones del principio de una línea
const limpiarLinea = (l) => l.replace(/^[\s\p{Extended_Pictographic}️‍•·*▪▫►▶✓✔☑\-–—]+/u, '')
  .replace(/[\s\p{Extended_Pictographic}️‍]+$/u, '').replace(/\s+/g, ' ').trim();
const quitarNumero = (l) => l.replace(/^(paso\s*)?\d{1,2}\s*[.)º:\-–]\s*/i, '').trim();
const RE_ING = /^(ingredientes|ingredients|zutaten|ingrediente|składniki|ингредиенты|lo que necesitas|necesitas)\b/i;
const RE_PREP = /^(preparaci[oó]n|elaboraci[oó]n|pasos|instrucciones|modo de (preparaci[oó]n|hacerlo)|c[oó]mo (se )?hac(e|erlo)|procedimiento|method|directions|instructions|zubereitung|przygotowanie|preparare|приготовление)\b/i;
const RE_UNIDAD = /\b(\d+([.,]\d+)?|½|¼|¾|una?|dos|tres|cuatro)\s*(g|gr|grs|gramos|kg|kilos?|ml|cl|l|litros?|cdas?|cdtas?|cucharadas?|cucharaditas?|tazas?|vasos?|dientes?|pizcas?|latas?|botes?|sobres?|unidad(es)?|rodajas?|ramas?|hojas?|puñados?|chorritos?)\b/i;
const RE_META = /(\d+)\s*(personas|raciones|comensales|pax|porciones)|(tiempo|duraci[oó]n)\s*:|^\s*(\d+\s*(min|minutos|h|horas)\b)/i;

function pareceIngrediente(l) {
  if (l.length > 70) return false;
  return /^(\d|½|¼|¾)/.test(l) || RE_UNIDAD.test(l) || /\b(al gusto|c\/n|cantidad necesaria)\b/i.test(l);
}

// «Lentejas: 400 g» → «400 g lentejas»
function ordenarIngrediente(l) {
  const m = l.match(/^([^\d:]{2,40}?)\s*[:\-–]\s*(\d.*)$/);
  return m ? `${m[2].trim()} ${m[1].trim().toLowerCase()}` : l;
}

function leerJSON(t) {
  const m = t.match(/\{[\s\S]*\}/);
  if (!m) return null;
  let j;
  try { j = JSON.parse(m[0]); } catch (e) {
    try { j = JSON.parse(m[0].replace(/[“”]/g, '"').replace(/,\s*([\]}])/g, '$1')); } catch (e2) { return null; }
  }
  const r = (Array.isArray(j.recetas) && j.recetas[0]) || j.receta || j;
  const ing = Array.isArray(r.ingredientes) ? r.ingredientes : Array.isArray(r.ingredients) ? r.ingredients : null;
  if (!ing) return null;
  const pasos = Array.isArray(r.pasos) ? r.pasos : Array.isArray(r.steps) ? r.steps : typeof r.pasos === 'string' ? r.pasos.split(/\n+/) : [];
  return {
    nombre: String(r.nombre || r.name || '').trim(),
    tipo: String(r.tipo || '').toLowerCase().trim(),
    personas: parseInt(r.personas, 10) || 4,
    tiempo: String(r.tiempo || '').trim(),
    ing: ing.map((x) => limpiarLinea(String(x))).filter(Boolean),
    pasos: pasos.map((x) => quitarNumero(limpiarLinea(String(x)))).filter(Boolean),
  };
}

// Texto de una receta tal cual (de un post, una nota, un correo…)
function leerTexto(t) {
  const lineas = t.split(/\r?\n/).map(limpiarLinea)
    .map((l) => l.replace(/(^|\s)[#@][\p{L}\p{N}_]+/gu, '').trim())   // sin hashtags ni menciones
    .filter((l) => l && !/^(ver más|ver traducción|me gusta|likes?|\d+ (me gusta|comentarios))\b/i.test(l));
  if (!lineas.length) return null;
  const todo = lineas.join('\n');
  const personas = parseInt(todo.match(/(\d+)\s*(personas|raciones|comensales|pax|porciones)/i)?.[1], 10) || 4;
  const tiempo = lineas.filter((l) => l.length < 50).join('\n').match(/(\d+\s*(?:min(?:utos)?|h(?:oras?)?)\b)/i)?.[1] || '';
  const esCabecera = (l, re) => l.length < 45 && re.test(l.replace(/[:.]+$/, ''));
  const iIng = lineas.findIndex((l) => esCabecera(l, RE_ING));
  const iPrep = lineas.findIndex((l) => esCabecera(l, RE_PREP));
  const meta = (l) => RE_META.test(l) && l.length < 50;
  let nombre = '';
  let ing = [];
  let pasos = [];
  if (iIng >= 0) {
    const fin = iPrep > iIng ? iPrep : lineas.length;
    const bloque = lineas.slice(iIng + 1, fin).filter((l) => !meta(l));
    // Sin cabecera de preparación: los ingredientes acaban donde empiezan las frases largas
    const corte = iPrep > iIng ? bloque.length : bloque.findIndex((l) => l.length > 70 || (/[.!]$/.test(l) && !pareceIngrediente(l)));
    ing = bloque.slice(0, corte < 0 ? bloque.length : corte);
    pasos = iPrep > iIng ? lineas.slice(iPrep + 1) : bloque.slice(corte < 0 ? bloque.length : corte);
    nombre = lineas.slice(0, iIng).find((l) => l.length <= 60 && !meta(l) && !esCabecera(l, RE_PREP)) || '';
    if (iPrep >= 0 && iPrep < iIng) pasos = lineas.slice(iPrep + 1, iIng);
  } else {
    const resto = [];
    lineas.forEach((l, i) => {
      if (meta(l)) return;
      if (pareceIngrediente(l)) ing.push(l);
      else if (i === 0 && l.length <= 60 && !esCabecera(l, RE_PREP)) nombre = l;
      else if (!esCabecera(l, RE_PREP)) resto.push(l);
    });
    pasos = resto;
  }
  ing = ing.filter((l) => !meta(l)).map(ordenarIngrediente);
  pasos = pasos.filter((l) => !meta(l) && !esCabecera(l, RE_ING)).map(quitarNumero).filter(Boolean);
  if (!ing.length) return null;
  return { nombre: nombre.replace(/[:.]+$/, ''), tipo: '', personas, tiempo, ing, pasos };
}

const leerReceta = (t) => leerJSON(t) || leerTexto(t);

// ---------- Pantalla ----------

// opts.dish: rellenar la receta de un plato que ya existe
function abrirImportarReceta(opts = {}) {
  const dish = opts.dish || null;
  const fotos = [];   // { blob, url }
  openSheet(`
    <div class="sheet-head"><h3>📷 ${T('Receta desde foto, papel o web')}</h3><button type="button" class="close" data-close aria-label="${T('Cerrar')}">✕</button></div>
    ${dish ? '' : `<label class="field">${T('Nombre del plato')} <span class="muted small" style="font-weight:400">${T('(si no lo pones, lo saca de la receta)')}</span>
      <input type="text" id="ir-nombre" autocomplete="off" placeholder="${T('Ej.: Asado de cordero')}"></label>`}
    <div class="ir-paso">
      <p><strong>1. ${T('¿De dónde sale la receta?')}</strong></p>
      <div class="row">
        <label class="btn grow ir-file">📷 ${T('Hacer una foto')}<input type="file" id="ir-camara" accept="image/*" capture="environment" hidden></label>
        <label class="btn grow ir-file">🖼️ ${T('Fotos o capturas')}<input type="file" id="ir-galeria" accept="image/*" multiple hidden></label>
      </div>
      <div class="ir-fotos" id="ir-fotos"></div>
      <label class="field">${T('O el enlace de una web de recetas')}<input type="url" id="ir-url" inputmode="url" autocomplete="off" placeholder="https://…"></label>
      <p class="muted small">${T('Las fotos se guardan con la receta, para consultarlas cuando queráis. Si la receta es de Instagram, haz capturas de pantalla.')}</p>
    </div>
    <div class="ir-paso">
      <p><strong>2. ${T('Que la lea tu app de IA')}</strong></p>
      <button type="button" class="btn" id="ir-enviar">🤖 ${T('Enviar a mi app de IA')}</button>
      <p class="muted small">${T('Elige ChatGPT, Gemini, Claude… (la versión gratis vale). Si no sale en la lista, se copian las instrucciones: ábrela, pégalas y adjunta tú la foto.')}</p>
    </div>
    <div class="ir-paso">
      <p><strong>3. ${T('Pega aquí su respuesta')}</strong></p>
      <textarea id="ir-texto" placeholder="${esc(T('Pega la respuesta de la IA… o directamente el texto de una receta, por ejemplo el de un post o una nota.'))}"></textarea>
    </div>
    <button type="button" class="btn primary" id="ir-ok">${T('Crear la receta')}</button>
    <p class="muted small">${T('Sin texto, se guardan solo las fotos y la receta se puede escribir luego.')} ${T('La app no envía nada: la foto solo la ve la IA que tú elijas, con tu cuenta.')}</p>
  `);
  const sheet = $('#sheet');

  const pintarFotos = () => {
    $('#ir-fotos').innerHTML = fotos.map((f, i) => `<div class="receta-foto-box"><div class="receta-foto"><img src="${f.url}" alt=""></div><button type="button" class="foto-quitar" data-i="${i}" aria-label="${T('Quitar la foto')}">✕</button></div>`).join('');
    $('#ir-fotos').querySelectorAll('[data-i]').forEach((b) => b.onclick = () => { URL.revokeObjectURL(fotos[+b.dataset.i].url); fotos.splice(+b.dataset.i, 1); pintarFotos(); });
  };
  const anadir = async (input) => {
    for (const file of [...input.files].slice(0, 6 - fotos.length)) {
      try { const blob = await Fotos.reducir(file); fotos.push({ blob, url: URL.createObjectURL(blob) }); } catch (e) { toast(T('No he podido abrir esa foto')); }
    }
    input.value = '';
    pintarFotos();
  };
  $('#ir-camara').onchange = (e) => anadir(e.target);
  $('#ir-galeria').onchange = (e) => anadir(e.target);

  $('#ir-enviar').onclick = async () => {
    const url = $('#ir-url').value.trim();
    if (!fotos.length && !url) { toast(T('Primero elige una foto o pega un enlace')); return; }
    const texto = promptReceta(url, fotos.length > 0);
    const files = fotos.map((f, i) => new File([f.blob], `receta-${i + 1}.jpg`, { type: 'image/jpeg' }));
    navigator.clipboard?.writeText(texto).catch(() => {});
    const datos = files.length ? { files, text: texto } : { text: texto };
    if (navigator.share && (!files.length || navigator.canShare?.(datos))) {
      try { await navigator.share(datos); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    toast(T('Instrucciones copiadas: pégalas en tu app de IA y adjunta la foto'));
  };

  $('#ir-ok').onclick = async () => {
    const texto = $('#ir-texto').value.trim();
    const r = texto ? leerReceta(texto) : null;
    if (texto && !r) { toast(T('No encuentro los ingredientes. Revisa que esté toda la receta, con un ingrediente por línea.')); return; }
    if (!texto && !fotos.length) { toast(T('Elige una foto o pega una receta')); return; }
    let d = dish;
    if (!d) {
      const nombre = platoEnEspanol(($('#ir-nombre').value || r?.nombre || '').trim());
      if (!nombre) { toast(T('Escribe el nombre del plato')); $('#ir-nombre').focus(); return; }
      const tipo = ALIAS_TIPO[r?.tipo] || r?.tipo;
      d = state.dishes.find((x) => norm(x.name) === norm(nombre));
      if (d?.recipe && r && !confirm(T('«{nombre}» ya tiene receta. ¿Cambiarla por esta?', { nombre: nombrePlato(d.name) }))) return;
      d ||= addDish(nombre, CATS_VALIDAS().includes(tipo) ? tipo : guessCat(nombre), 'ambos');
    }
    $('#ir-ok').disabled = true;
    try {
      for (const f of fotos) { (d.fotos ||= []).push(await Fotos.guardar(f.blob)); URL.revokeObjectURL(f.url); }
    } catch (e) {
      toast(T('No se han podido guardar las fotos en este móvil'));
    }
    if (r) d.recipe = { personas: Math.min(20, Math.max(1, r.personas || 4)), tiempo: r.tiempo, ing: r.ing, pasos: r.pasos };
    save();
    render();
    openRecipe(d.name);
    toast(r ? T('Receta creada. Si algo no cuadra, toca «Cambiar la receta».') : T('Fotos guardadas con «{nombre}»', { nombre: nombrePlato(d.name) }));
  };
}

'use strict';
/* Tutto Rajasthan – app di viaggio offline-first.
   - Contenuti comuni: data/tappe.json (tenuto sul dispositivo dal service worker).
   - Dati personali: memoria locale del dispositivo; con un token, sincronizzati
     come file JSON in un repository GitHub privato (un file per sezione).
   - Meteo: Open-Meteo quando c'è rete, altrimenti le medie del periodo. */

// A ogni pubblicazione cambiare insieme questo valore e quello in versione.json.
const VERSIONE = '2026-12-10.17';
// Ogni sezione è un file a sé nel repository privato dei dati (sincronizzazione con GitHub).
const SEZIONI = ['segni', 'scadenze', 'bagagli', 'documenti', 'foto', 'simulatore'];
const LISTE = {
  scadenze: { nome: 'Scadenze', spunta: 'fatto', conData: true },
  bagagli: { nome: 'Bagagli', spunta: 'nello zaino', stati: ['posseduto', 'da comprare', 'da decidere'] },
  documenti: { nome: 'Documenti e salute', spunta: 'fatto', conData: true }
};
const FOTO = { adesso: 'Adesso', situazioni: 'Situazioni', ricette: 'Ricette', fotocamera: 'Fotocamera', trucchi: 'Trucchi e regole' };

/* ---------- Memoria locale ---------- */
let memoriaOk = true;
const LS = {
  get(k, d) {
    try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); }
    catch (e) { return d; }
  },
  set(k, v) {
    try { localStorage.setItem(k, JSON.stringify(v)); return true; }
    catch (e) { memoriaOk = false; mostraAvvisoMemoria(); return false; }
  },
  del(k) { try { localStorage.removeItem(k); } catch (e) { /* niente */ } }
};
try { localStorage.setItem('rj.prova', '1'); localStorage.removeItem('rj.prova'); }
catch (e) { memoriaOk = false; }

const DB = {};        // DB[sezione] = { items: { id: voce } }
const modifiche = {}; // contatore delle modifiche per sezione, per capire se la sync è ancora valida
let inAttesa = LS.get('rj.attesa', {});
for (const s of SEZIONI) { DB[s] = LS.get('rj.d.' + s, { items: {} }); if (!DB[s].items) DB[s] = { items: {} }; modifiche[s] = 0; }

function salvaSezione(s) { LS.set('rj.d.' + s, DB[s]); }
function segnaAttesa(s, v) {
  if (v) inAttesa[s] = true; else delete inAttesa[s];
  LS.set('rj.attesa', inAttesa);
  aggiornaStato();
}
function voce(s, id) { const v = DB[s].items[id]; return v && !v.del ? v : null; }
function voci(s) { return Object.values(DB[s].items).filter((v) => !v.del); }
function scrivi(s, id, campi) {
  const prima = DB[s].items[id] || { id };
  DB[s].items[id] = Object.assign({}, prima, campi, { id, mod: Date.now(), del: false });
  modifiche[s]++;
  salvaSezione(s);
  segnaAttesa(s, true);
  programmaSync();
}
function elimina(s, id) {
  if (!DB[s].items[id]) return;
  DB[s].items[id] = { id, del: true, mod: Date.now() };
  modifiche[s]++;
  salvaSezione(s);
  segnaAttesa(s, true);
  programmaSync();
}
function nuovoId() { return 'v' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
function perOrdine(a, b) { return (a.ord || 9999) - (b.ord || 9999) || String(a.titolo).localeCompare(String(b.titolo)); }

/* ---------- Utilità ---------- */
const $ = (sel, el) => (el || document).querySelector(sel);
function esc(t) {
  return String(t == null ? '' : t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function slug(t) {
  return String(t).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}
function dataDa(iso) { const p = iso.split('-').map(Number); return new Date(p[0], p[1] - 1, p[2]); }
function isoDi(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
function oggiIso() { return isoDi(new Date()); }
function giorniTra(a, b) { return Math.round((dataDa(b) - dataDa(a)) / 86400000); }
const fmtGiorno = new Intl.DateTimeFormat('it-IT', { weekday: 'short', day: 'numeric', month: 'short' });
const fmtLungo = new Intl.DateTimeFormat('it-IT', { weekday: 'long', day: 'numeric', month: 'long' });
const fmtBreve = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short' });
const fmtOra = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
function testoAParagrafi(t) { return esc(t).replace(/\n/g, '<br>'); }
function quantoManca(iso) { const g = giorniTra(oggiIso(), iso); return g === 0 ? 'oggi' : g === 1 ? 'domani' : g > 1 ? 'tra ' + g + ' giorni' : 'scaduta'; }

const ICO = {
  foto: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>',
  info: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.01"/></svg>',
  telefono: '<svg class="tel" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 16.5v3a2 2 0 01-2.2 2 19.8 19.8 0 01-8.6-3.1 19.5 19.5 0 01-6-6A19.8 19.8 0 011.1 3.7 2 2 0 013.1 1.5h3a2 2 0 012 1.7c.1 1 .4 1.9.7 2.8a2 2 0 01-.5 2.1L7 9.4a16 16 0 006 6l1.3-1.3a2 2 0 012.1-.4c.9.3 1.8.6 2.8.7a2 2 0 011.8 2z"/></svg>',
  sx: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>',
  dx: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>',
  piedi: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="13" cy="4" r="1.8"/><path d="M11 21l2-6-2.5-2.5 1-5L15 9l2.5 3"/><path d="M11.5 7.5L8 9.5 7 13"/><path d="M13 15l2 6"/></svg>',
  pulmino: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 16.5V7.5A2 2 0 015 5.5h10.5l4.5 5v6h-1.5"/><path d="M3 16.5h1.5M9.5 16.5h5"/><circle cx="7" cy="17" r="2"/><circle cx="17" cy="17" r="2"/><path d="M3 10.5h17M8.5 5.5v5M13.5 5.5v5"/></svg>',
  letto: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 18V6M3 14h18v4M21 14v-2a3 3 0 00-3-3h-7v5"/><circle cx="7" cy="11" r="2"/></svg>',
  aereo: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M21 15.5v-2l-8-5V3.5a1.5 1.5 0 00-3 0v5l-8 5v2l8-2.5V18l-2 1.5V21l3.5-1 3.5 1v-1.5L13 18v-5z" transform="rotate(90 12 12)"/></svg>',
  giu: '<svg class="giu" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>',
  freccia: '<svg class="freccia" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M9 5l7 7-7 7"/></svg>',
  penna: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20l1-4.5L16.5 4a2.1 2.1 0 013 3L8 18.5z"/></svg>',
  piu: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  campana: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 16.5V11a6 6 0 0112 0v5.5l1.5 2h-15z"/><path d="M10 21h4"/></svg>',
  libro: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5.5A2.5 2.5 0 016.5 3H20v15H6.5A2.5 2.5 0 004 20.5z"/><path d="M4 20.5A2.5 2.5 0 016.5 23H20"/></svg>',
  mappa: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s-6.5-6-6.5-11a6.5 6.5 0 0113 0c0 5-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.4"/></svg>',
  lucchetto: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>',
  sole: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="14" r="4"/><path d="M12 4v3M4.5 14H2M22 14h-2.5M6.3 8.3 4.8 6.8M17.7 8.3l1.5-1.5M3 19h18"/></svg>',
  posate: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M7 3v8M5 3v4a2 2 0 0 0 4 0V3M7 11v10M16 3c-2 1.5-2.5 4-2.5 7H16v11"/></svg>',
  bussola: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M15.5 8.5l-2 5-5 2 2-5z"/></svg>'
};
function arco(colore, largo, classe) {
  return '<svg class="' + (classe || 'arco') + '" width="' + largo + '" height="' + Math.round(largo * 1.15) + '" viewBox="0 0 40 46" aria-hidden="true"><path fill="' + esc(colore) + '" d="M0 46V20C0 10 9 7 20 0c11 7 20 10 20 20v26z"/></svg>';
}
function suColore(hex) {
  const n = parseInt(String(hex).slice(1), 16), r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  return (0.299 * r + 0.587 * g + 0.114 * b) > 150 ? '#161b3a' : '#ffffff';
}
function stileCitta(t) { return t ? ' style="--citta:' + esc(t.colore) + ';--su-citta:' + suColore(t.colore) + '"' : ''; }

/* ---------- Contenuti comuni ---------- */
let CONT = null;
async function caricaContenuti() {
  try {
    const r = await fetch('data/tappe.json');
    if (!r.ok) throw new Error('HTTP ' + r.status);
    CONT = await r.json();
    LS.set('rj.contenuti', CONT);
  } catch (e) {
    CONT = LS.get('rj.contenuti', null);
  }
}
function tappa(id) { return CONT.tappe.find((t) => t.id === id); }
// Tappe: località del programma in ordine di viaggio; notte = ci si dorme, le altre sono di passaggio.
function notti() { return CONT.tappe.filter((t) => t.notte !== false); }
// La tappa che rappresenta un giorno (meteo, colore, foto): l'ultima città in cui si dorme quel giorno, altrimenti la prima tappa.
function tappaDelGiorno(g) { if (!g || !g.tappe.length) return null; const n = g.tappe.map(tappa).filter((t) => t && t.notte !== false); return n.length ? n[n.length - 1] : tappa(g.tappe[0]); }
// Dal 29/11 le soste lungo la strada sono tappe a sé e Ajmer-Pushkar è diviso: id vecchi → nuovi.
function migra() { return (CONT && CONT.migra) || { tappe: {}, posti: {} }; }
let VECCHI_ID = null;
function idVecchio(id) { if (!VECCHI_ID || VECCHI_ID.cont !== CONT) { const m = {}; Object.entries(migra().posti).forEach(([a, b]) => { m[b] = a; }); VECCHI_ID = { cont: CONT, m }; } return VECCHI_ID.m[id] || ''; }
// Tappa attuale di un posto aggiunto dal gruppo quando la sua tappa non c'è più (ajmer-pushkar): la più vicina tra quelle nate da lì.
function tappaAttuale(p) {
  if (!p || !p.tappa || tappa(p.tappa)) return p ? p.tappa : '';
  const nuove = CONT.tappe.filter((t) => (t.da || []).indexOf(p.tappa) >= 0 || t.id === migra().tappe[p.tappa]);
  const c = p.c || (p.pid && gp('p:' + p.pid) && gp('p:' + p.pid).c);
  if (c && nuove.length) return nuove.slice().sort((a, b) => distanzaKm(c, [a.lat, a.lon]) - distanzaKm(c, [b.lat, b.lon]))[0].id;
  return migra().tappe[p.tappa] || p.tappa;
}
function giorniDi(id) { return CONT.giorni.filter((g) => g.tappe.indexOf(id) >= 0); }

/* ---------- Sole: alba e tramonto calcolati sul dispositivo (ora indiana) ---------- */
function sole(iso, lat, lon, alba) {
  const p = iso.split('-').map(Number), N = Math.round((Date.UTC(p[0], p[1] - 1, p[2]) - Date.UTC(p[0], 0, 0)) / 864e5);
  const R = Math.PI / 180, lh = lon / 15, t = N + ((alba ? 6 : 18) - lh) / 24, M = 0.9856 * t - 3.289;
  let L = (M + 1.916 * Math.sin(M * R) + 0.020 * Math.sin(2 * M * R) + 282.634) % 360; if (L < 0) L += 360;
  let RA = Math.atan(0.91764 * Math.tan(L * R)) / R; RA = ((RA % 360) + 360) % 360;
  RA += Math.floor(L / 90) * 90 - Math.floor(RA / 90) * 90; RA /= 15;
  const sd = 0.39782 * Math.sin(L * R), cd = Math.cos(Math.asin(sd));
  const cH = (Math.cos(90.833 * R) - sd * Math.sin(lat * R)) / (cd * Math.cos(lat * R));
  if (cH > 1 || cH < -1) return null;
  let H = Math.acos(cH) / R; if (alba) H = 360 - H; H /= 15;
  const loc = (((H + RA - 0.06571 * t - 6.622 - lh + 5.5) % 24) + 24) % 24;
  let h = Math.floor(loc), m = Math.round((loc - h) * 60); if (m === 60) { h++; m = 0; }
  return h + ':' + String(m).padStart(2, '0');
}

/* ---------- Meteo (Open-Meteo) ---------- */
let METEO = LS.get('rj.meteo', null);
let meteoInCorso = false;
function cielo(c) {
  if (c == null) return '';
  if (c === 0) return 'sereno';
  if (c <= 2) return 'poco nuvoloso';
  if (c === 3) return 'coperto';
  if (c === 45 || c === 48) return 'nebbia';
  if (c <= 57) return 'pioviggine';
  if (c <= 67) return 'pioggia';
  if (c <= 77) return 'neve';
  if (c <= 82) return 'rovesci';
  return 'temporale';
}
function aria(aqi) {
  if (aqi == null) return '';
  return aqi <= 50 ? 'buona' : aqi <= 100 ? 'discreta' : aqi <= 150 ? 'scadente' : aqi <= 200 ? 'insalubre' : aqi <= 300 ? 'molto insalubre' : 'pericolosa';
}
async function aggiornaMeteo(forza) {
  if (!CONT || meteoInCorso || !navigator.onLine) return;
  if (!forza && METEO && Date.now() - METEO.t < 3600e3) return;
  meteoInCorso = true;
  try {
    const lat = CONT.tappe.map((t) => t.lat).join(','), lon = CONT.tappe.map((t) => t.lon).join(',');
    const q = 'latitude=' + lat + '&longitude=' + lon + '&timezone=Asia%2FKolkata';
    const r = await fetch('https://api.open-meteo.com/v1/forecast?' + q + '&current=temperature_2m,weather_code&daily=weather_code,temperature_2m_max,temperature_2m_min&forecast_days=16');
    if (!r.ok) throw new Error('meteo ' + r.status);
    let j = await r.json(); if (!Array.isArray(j)) j = [j];
    const per = {};
    CONT.tappe.forEach((t, i) => {
      const o = j[i]; if (!o) return;
      const giorni = {}; const d = o.daily || {};
      (d.time || []).forEach((g, k) => { giorni[g] = { min: d.temperature_2m_min && d.temperature_2m_min[k], max: d.temperature_2m_max && d.temperature_2m_max[k], c: d.weather_code && d.weather_code[k] }; });
      per[t.id] = { ora: o.current ? { t: o.current.temperature_2m, c: o.current.weather_code } : null, giorni };
    });
    try {
      const ra = await fetch('https://air-quality-api.open-meteo.com/v1/air-quality?' + q + '&current=us_aqi,pm2_5');
      if (ra.ok) { let a = await ra.json(); if (!Array.isArray(a)) a = [a]; CONT.tappe.forEach((t, i) => { if (per[t.id] && a[i] && a[i].current) per[t.id].aria = { aqi: a[i].current.us_aqi, pm: a[i].current.pm2_5 }; }); }
    } catch (e) { /* la qualità dell'aria è un di più */ }
    METEO = { t: Date.now(), per }; LS.set('rj.meteo', METEO);
    if (rotta.nome === 'tappa' || rotta.nome === 'viaggio' || rotta.nome === 'foto') disegnaSePossibile();
  } catch (e) { /* senza meteo restano le medie del periodo */ }
  meteoInCorso = false;
}
function gradi(n) { return n == null ? '' : Math.round(n) + '°'; }

/* ---------- Grafici del meteo ---------- */
const T_MIN = 0, T_MAX = 32;
function pctT(t) { return Math.max(0, Math.min(100, (t - T_MIN) / (T_MAX - T_MIN) * 100)); }
function barraT(min, max, adesso) {
  return '<div class="scala-t" role="img" aria-label="Da ' + Math.round(min) + ' a ' + Math.round(max) + ' gradi"><span>' + gradi(min) + '</span><div class="traccia"><i style="left:' + pctT(min) + '%;width:' + (pctT(max) - pctT(min)) + '%"></i>' + (adesso != null ? '<b style="left:' + pctT(adesso) + '%" title="Adesso ' + gradi(adesso) + '"></b>' : '') + '</div><span>' + gradi(max) + '</span></div>';
}
function icoCielo(c) {
  const sole = '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>';
  const nuvola = '<path d="M7 18h10a4 4 0 00.6-7.96A5.5 5.5 0 007 10.7 3.7 3.7 0 007 18z"/>';
  const nuvolaAlta = '<path d="M7 15h10a4 4 0 00.6-7.96A5.5 5.5 0 007 7.7 3.7 3.7 0 007 15z"/>';
  let d;
  if (c === 0) d = sole;
  else if (c <= 2) d = '<circle cx="8" cy="8" r="3"/><path d="M8 2v1.3M2 8h1.3M3.8 3.8l.9.9M12.2 3.8l-.9.9"/><path d="M9.5 19.5h8a3.5 3.5 0 00.5-6.96A4.8 4.8 0 009.3 13 3.3 3.3 0 009.5 19.5z"/>';
  else if (c === 3) d = nuvola;
  else if (c === 45 || c === 48) d = '<path d="M5 8h14M3 12h18M5 16h14M8 20h8"/>';
  else if (c <= 82 && !(c >= 71 && c <= 77)) d = nuvolaAlta + '<path d="M8.5 18v2.5M12 18v3.5M15.5 18v2.5"/>';
  else if (c <= 77) d = nuvolaAlta + '<path d="M8.5 19.5h.01M12 21h.01M15.5 19.5h.01"/>';
  else d = nuvolaAlta + '<path d="M12.5 16l-2.5 3.5h3.5L11.5 23"/>';
  return '<svg class="cielo" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + '</svg>';
}
const FASCE_ARIA = [[50, '#2e9e5b'], [100, '#e6c229'], [150, '#f08c2e'], [200, '#d64545'], [300, '#8e4ba8'], [500, '#7a2b3a']];
function scalaAria(aqi) {
  let pos = 100, da = 0;
  for (let i = 0; i < FASCE_ARIA.length; i++) { const a = FASCE_ARIA[i][0]; if (aqi <= a) { pos = (i + (aqi - da) / (a - da)) / FASCE_ARIA.length * 100; break; } da = a; }
  return '<div class="scala-aria" role="img" aria-label="Qualità dell\'aria ' + esc(aria(aqi)) + ', indice ' + Math.round(aqi) + ' su una scala da 0 a 500"><div class="fasce">' + FASCE_ARIA.map((f) => '<i style="background:' + f[1] + '"></i>').join('') + '<b style="left:' + pos + '%"></b></div><div class="estremi"><span>buona</span><span>pericolosa</span></div></div>';
}
function graficoViaggio() {
  const W = 360, H = 178, x0 = 34, passo = 19, y0 = 14, ph = 112, oggi = oggiIso();
  const y = (t) => y0 + ph - (Math.max(T_MIN, Math.min(T_MAX, t)) - T_MIN) / (T_MAX - T_MIN) * ph;
  let s = '<svg class="grafico" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Temperature minime e massime per ogni giorno del viaggio">';
  [0, 10, 20, 30].forEach((g) => { s += '<line class="griglia" x1="' + (x0 - 4) + '" x2="' + (W - 2) + '" y1="' + y(g) + '" y2="' + y(g) + '"/><text class="asse" x="' + (x0 - 8) + '" y="' + (y(g) + 4) + '" text-anchor="end">' + g + '°</text>'; });
  let prec = null, previsioni = 0;
  CONT.giorni.forEach((g, i) => {
    const cx = x0 + i * passo + passo / 2;
    s += '<text class="asse' + (g.data === oggi ? ' oggi' : '') + '" x="' + cx + '" y="' + (y0 + ph + 16) + '" text-anchor="middle">' + (i + 1) + '</text>';
    const t = tappaDelGiorno(g);
    if (!t) { prec = null; return; }
    const m = METEO && METEO.per[t.id], p = m && m.giorni[g.data] && m.giorni[g.data].max != null ? m.giorni[g.data] : null;
    const mn = p ? p.min : t.clima.min, mx = p ? p.max : t.clima.max; if (p) previsioni++;
    const yy = y(mx), hh = Math.max(9, y(mn) - y(mx));
    s += '<a href="#tappa/' + esc(t.id) + '"><title>' + esc(fmtBreve.format(dataDa(g.data)) + ', ' + t.nome + ': da ' + Math.round(mn) + '° a ' + Math.round(mx) + '° (' + (p ? 'previsione' : 'media del periodo') + ')') + '</title><rect x="' + (cx - passo / 2) + '" y="' + y0 + '" width="' + passo + '" height="' + (ph + 22) + '" fill="transparent"/>';
    s += p ? '<rect x="' + (cx - 5.5) + '" y="' + yy + '" width="11" height="' + hh + '" rx="5.5" fill="' + esc(t.colore) + '"/>' : '<rect x="' + (cx - 4.25) + '" y="' + (yy + 1.25) + '" width="8.5" height="' + (hh - 2.5) + '" rx="4.25" fill="none" stroke="' + esc(t.colore) + '" stroke-width="2.5"/>';
    s += '</a>';
    if (prec !== t.id) s += '<text class="asse nome" x="' + (cx - 6) + '" y="' + (y0 + ph + 32) + '">' + esc(t.sigla || '') + '</text>';
    prec = t.id;
  });
  s += '</svg><p class="legenda">' + (previsioni ? '<span><i class="q piena"></i>Previsione</span>' : '') + '<span><i class="q vuota"></i>Media del periodo</span></p>';
  if (!previsioni) s += '<p class="piccolo">Le previsioni sostituiscono le medie da circa due settimane prima di ogni giorno.</p>';
  return s;
}

/* ---------- Versione e aggiornamento dell'app ---------- */
/* ---------- Tema: chiaro, scuro o come il sistema ---------- */
function applicaTema() {
  const t = LS.get('rj.tema', 'sistema'), r = document.documentElement;
  if (t === 'chiaro' || t === 'scuro') r.setAttribute('data-tema', t); else r.removeAttribute('data-tema');
  const scuro = t === 'scuro' || (t !== 'chiaro' && window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches);
  const m = document.querySelector('meta[name="theme-color"]'); if (m) m.setAttribute('content', scuro ? '#161a36' : '#24306b');
}
applicaTema();
if (window.matchMedia) { const mq = matchMedia('(prefers-color-scheme: dark)'); (mq.addEventListener ? mq.addEventListener('change', applicaTema) : mq.addListener(applicaTema)); }

let versioneNuova = null, versionePronta = false, versioneSito = '';
// GitHub Pages tiene i file in cache fino a 10 minuti: subito dopo una pubblicazione può ancora dare app.js vecchio
// anche se versione.json è già nuovo. Per questo la versione nuova si scarica con indirizzi "?fresco=VERSIONE"
// (che saltano quella cache), si controlla che app.js sia davvero quello nuovo e solo allora si mette nella copia locale.
const FILE_APP = ['index.html', 'app.css', 'app.js', 'data/tappe.json', 'manifest.webmanifest', 'sw.js'];
async function scaricaVersione(v) {
  const file = {};
  for (const f of FILE_APP) {
    const r = await fetch(f + '?fresco=' + encodeURIComponent(v) + '-' + Date.now(), { cache: 'no-store' });
    if (!r.ok) throw new Error('sito');
    file[f] = await r.text();
  }
  if (file['app.js'].indexOf("const VERSIONE = '" + v + "'") < 0) throw new Error('nonpronta');
  if ('caches' in window) {
    const nomi = (await caches.keys()).filter((n) => /^rajasthan-v/.test(n));
    const tipi = { html: 'text/html', css: 'text/css', js: 'text/javascript', json: 'application/json', webmanifest: 'application/manifest+json' };
    for (const n of nomi) {
      const c = await caches.open(n);
      for (const f of FILE_APP) {
        if (f === 'sw.js') continue;
        const t = tipi[f.split('.').pop()] || 'text/plain';
        await c.put(new URL(f, location.href).href, new Response(file[f], { headers: { 'Content-Type': t + '; charset=utf-8' } }));
      }
    }
  }
  try { LS.set('rj.contenuti', JSON.parse(file['data/tappe.json'])); } catch (e) { /* resta la copia di prima */ }
  if ('serviceWorker' in navigator) { const reg = await navigator.serviceWorker.getRegistration(); if (reg) { try { await reg.update(); } catch (e) { /* il service worker si aggiorna alla prossima apertura */ } } }
}
async function controllaVersione() {
  if (!navigator.onLine || versionePronta) return;
  try {
    const r = await fetch('versione.json?fresco=' + Date.now(), { cache: 'no-store' });
    if (!r.ok) return;
    const j = await r.json();
    versioneSito = (j && j.v) || '';
    versioneNuova = j && j.v && j.v !== VERSIONE ? j.v : null;
    if (!versioneNuova) { if (rotta.nome === 'impostazioni') disegnaSePossibile(); return; }
    // Si scarica in silenzio: quando è tutto sul dispositivo compare l'avviso, e "Aggiorna" ricarica e basta.
    try { await scaricaVersione(versioneNuova); versionePronta = true; } catch (e) { return; }
    const b = $('#bannerVersione'); if (b) b.hidden = false;
    if (rotta.nome === 'impostazioni') disegnaSePossibile();
  } catch (e) { /* senza rete non si controlla */ }
}
async function aggiornaApp(messaggio, forza) {
  const dire = (t) => { if (messaggio) messaggio.textContent = t; };
  if (versionePronta && !forza) { location.reload(); return; }
  if (!navigator.onLine) { dire('Serve la rete per aggiornare.'); return; }
  try {
    const r = await fetch('versione.json?fresco=' + Date.now(), { cache: 'no-store' });
    if (!r.ok) throw new Error('sito');
    const v = (await r.json()).v; versioneSito = v;
    if (v === VERSIONE && !forza) { dire('Hai già l\'ultima versione (' + VERSIONE + ').'); return; }
    // Riparazione: si assicura che il service worker ci sia, poi si riscrive la copia locale da capo.
    if (forza && 'serviceWorker' in navigator) { try { await navigator.serviceWorker.register('sw.js'); await Promise.race([navigator.serviceWorker.ready, new Promise((ok) => setTimeout(ok, 8000))]); } catch (e) { /* si va avanti */ } }
    dire('Scarico la versione nuova…');
    for (let i = 0; ; i++) {
      try { await scaricaVersione(v); break; }
      catch (e) {
        if (e.message !== 'nonpronta' || i >= 5) throw e;
        dire('Il sito sta ancora pubblicando la versione nuova: riprovo tra 20 secondi…');
        await new Promise((ok) => setTimeout(ok, 20000));
      }
    }
    location.reload();
  } catch (e) { dire(e.message === 'nonpronta' ? 'Il sito non ha ancora la versione nuova: riprova tra qualche minuto. Non è stato cambiato nulla.' : 'Il sito non risponde: riprova più tardi. Non è stato cambiato nulla.'); }
}

/* ---------- Foto delle tappe: scaricate una volta e tenute sul dispositivo ---------- */
async function scaricaFoto() {
  if (!CONT || !navigator.onLine || !('caches' in window)) return;
  try {
    const cache = await caches.open('rajasthan-foto');
    for (const t of CONT.tappe) {
      if (!t.foto || !t.foto.url) continue;
      if (await cache.match(t.foto.url)) continue;
      try { const r = await fetch(t.foto.url, { mode: 'cors' }); if (r.ok) await cache.put(t.foto.url, r); } catch (e) { /* si riprova alla prossima apertura */ }
    }
  } catch (e) { /* le foto sono un di più */ }
}

/* ---------- Sincronizzazione con GitHub ---------- */
function token() { return LS.get('rj.token', ''); }
function repo() { return LS.get('rj.repo', ''); }
function modoSync() { return token() ? 'github' : ''; }
let statoSync = { fase: 'fermo', errore: '', ultima: LS.get('rj.ultimaSync', 0) };
let inCorso = false, daRifare = false, timerSync = null;

function b64DaTesto(t) {
  const b = new TextEncoder().encode(t); let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
  return btoa(s);
}
function testoDaB64(b64) {
  const s = atob(b64.replace(/\s/g, '')); const b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
  return new TextDecoder().decode(b);
}

/* GitHub: un file per sezione in un repository privato. */
async function gh(percorso, opzioni) {
  const o = Object.assign({ cache: 'no-store' }, opzioni || {});
  o.headers = Object.assign({ Authorization: 'Bearer ' + token(), Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' }, o.headers || {});
  return fetch('https://api.github.com/repos/' + repo() + percorso, o);
}
const SU_GITHUB = {
  async leggi(s) {
    const r = await gh('/contents/' + s + '.json?ref=main');
    if (r.status === 200) {
      const j = await r.json();
      try { return { items: (JSON.parse(testoDaB64(j.content || '')).items) || {}, rif: j.sha }; }
      catch (e) { throw new Error('Il file ' + s + '.json nel repository non è leggibile.'); }
    }
    if (r.status === 404) return { items: {}, rif: null };
    if (r.status === 401) throw new Error('Token non valido o scaduto.');
    if (r.status === 403) throw new Error('Accesso negato da GitHub (permessi del token o limite di richieste).');
    throw new Error('GitHub ha risposto ' + r.status + '.');
  },
  async scrivi(s, items, rif) {
    const corpo = { message: 'Aggiornamento ' + s + ' dall\'app', branch: 'main', content: b64DaTesto(JSON.stringify({ v: 1, items }, null, 1)) };
    if (rif) corpo.sha = rif;
    const p = await gh('/contents/' + s + '.json', { method: 'PUT', body: JSON.stringify(corpo) });
    if (p.status === 409 || p.status === 422) return 'conflitto';
    if (p.status === 404) throw new Error('Repository non trovato o token senza permesso di scrittura.');
    if (!p.ok) throw new Error('Salvataggio non riuscito (' + p.status + ').');
    return 'ok';
  }
};

function archivio() { return SU_GITHUB; }

function unisci(locale, remoto) {
  const uniti = Object.assign({}, remoto); let daInviare = false, daLocale = false;
  for (const id of Object.keys(locale)) {
    const l = locale[id], r = remoto[id];
    if (!r || (l.mod || 0) > (r.mod || 0)) { uniti[id] = l; daInviare = true; }
  }
  for (const id of Object.keys(remoto)) {
    const l = locale[id], r = remoto[id];
    if (!l || (r.mod || 0) > (l.mod || 0)) daLocale = true;
  }
  return { uniti, daInviare, daLocale };
}
async function sincronizzaSezione(s, tentativo) {
  const contatore = modifiche[s], dove = archivio();
  const rem = await dove.leggi(s);
  const esito = unisci(DB[s].items, rem.items);
  if (esito.daInviare) {
    const fatto = await dove.scrivi(s, esito.uniti, rem.rif);
    if (fatto === 'conflitto') {
      if (tentativo) throw new Error('Conflitto nel salvataggio di ' + s + '. Riprova.');
      return sincronizzaSezione(s, true);
    }
  }
  // Se nel frattempo ci sono state altre modifiche, si tengono quelle e si riprova dopo.
  if (modifiche[s] === contatore) {
    if (esito.daLocale) { DB[s].items = esito.uniti; salvaSezione(s); }
    segnaAttesa(s, false);
  } else if (esito.daLocale) {
    DB[s].items = unisci(DB[s].items, esito.uniti).uniti; salvaSezione(s);
  }
  return esito.daLocale;
}
async function sincronizza(tutte) {
  const modo = modoSync();
  if (!modo) { aggiornaStato(); return; }
  if (!navigator.onLine) { statoSync.fase = 'offline'; aggiornaStato(); return; }
  if (inCorso) { daRifare = true; return; }
  inCorso = true; statoSync.fase = 'sync'; statoSync.errore = ''; aggiornaStato();
  let cambiato = false;
  try {
    for (const s of SEZIONI) {
      if (tutte || inAttesa[s]) { if (await sincronizzaSezione(s)) cambiato = true; }
    }
    statoSync.fase = 'ok'; statoSync.ultima = Date.now(); LS.set('rj.ultimaSync', statoSync.ultima);
  } catch (e) {
    statoSync.errore = e && e.message ? e.message : 'Rete non raggiungibile.';
    if (statoSync.errore === 'ACCESSO') { statoSync.fase = 'accesso'; statoSync.errore = ''; }
    else {
      statoSync.fase = navigator.onLine ? 'errore' : 'offline';
      if (/Failed to fetch|NetworkError|Load failed/i.test(statoSync.errore)) statoSync.errore = 'Rete non raggiungibile.';
    }
  }
  inCorso = false; aggiornaStato();
  if (cambiato) disegnaSePossibile();
  if (daRifare) { daRifare = false; programmaSync(); }
}
function programmaSync() { clearTimeout(timerSync); timerSync = setTimeout(() => sincronizza(false), 3000); }

function aggiornaStato() {
  const p = $('#punto'); if (!p) return;
  const attesa = Object.keys(inAttesa).length, modo = modoSync();
  let c = 'grigio', t = 'Dati solo su questo dispositivo';
  if (modo) {
    if (statoSync.fase === 'sync') { c = 'blu'; t = 'Sincronizzazione in corso'; }
    else if (statoSync.fase === 'errore') { c = 'rosso'; t = 'Errore di sincronizzazione'; }
    else if (attesa) { c = 'ambra'; t = 'Modifiche in attesa di sincronizzazione'; }
    else { c = 'verde'; t = 'Sincronizzato'; }
  }
  p.className = 'punto ' + c; $('#stato').title = t; $('#stato').setAttribute('aria-label', t);
  const box = $('#statoDett'); if (box) box.innerHTML = htmlStatoSync();
}
function htmlStatoSync() {
  const attesa = Object.keys(inAttesa), modo = modoSync();
  if (!modo) return '<p>Per ora i dati stanno solo su questo dispositivo.</p>';
  let h = '<p><b>' + 'Sincronizzazione con GitHub attiva.' + '</b></p>';
  if (statoSync.fase === 'sync') h += '<p>Sincronizzazione in corso…</p>';
  else if (statoSync.fase === 'errore') h += '<p class="err">' + esc(statoSync.errore) + '</p>';
  else if (!navigator.onLine) h += '<p>Senza rete: la sincronizzazione riprende da sola.</p>';
  h += '<p>' + (attesa.length ? 'In attesa: ' + esc(attesa.join(', ')) + '.' : 'Nessuna modifica in attesa.') + '</p>';
  h += '<p class="tenue">Ultima sincronizzazione: ' + (statoSync.ultima ? esc(fmtOra.format(new Date(statoSync.ultima))) : 'mai') + '</p>';
  return h;
}
function mostraAvvisoMemoria() { const a = $('#avvisoMemoria'); if (a) a.hidden = false; }

/* ---------- Account (Firebase Authentication via REST, accesso col numero di telefono) ---------- */
// Chiave API web di Firebase: non è un segreto, identifica solo il progetto.
const FIREBASE_API_KEY = 'AIzaSyBkU8Dr_7L9hc_GlBO5f-2ynrsNEugd4cg';
// Account di Gerry: su questi le sezioni personali (Liste, Foto) si attivano anche su un dispositivo nuovo.
const PROPRIETARI = ['0nVrz5ha5XVtEXAaBAgfNfjrgL23'];
const URL_AUTH = 'https://identitytoolkit.googleapis.com/v1/';
let ACC = LS.get('rj.acc', null);
let SMS = null;                         // { tel, sessione } dopo l'invio del codice
const ERR_ACC = {
  INVALID_PHONE_NUMBER: 'Il numero non sembra valido: scrivilo col prefisso, per esempio +39 333 1234567.',
  MISSING_PHONE_NUMBER: 'Scrivi il numero di telefono.',
  INVALID_CODE: 'Codice sbagliato: controlla l\'SMS e riprova.', MISSING_CODE: 'Scrivi il codice arrivato via SMS.',
  SESSION_EXPIRED: 'Il codice è scaduto: fattene mandare uno nuovo.', CODE_EXPIRED: 'Il codice è scaduto: fattene mandare uno nuovo.',
  INVALID_SESSION_INFO: 'Il codice è scaduto: fattene mandare uno nuovo.',
  QUOTA_EXCEEDED: 'Troppi SMS inviati oggi: riprova domani.', TOO_MANY_ATTEMPTS_TRY_LATER: 'Troppi tentativi: riprova tra qualche minuto.',
  CAPTCHA_CHECK_FAILED: 'Il controllo anti-robot non è riuscito: riprova.', INVALID_APP_CREDENTIAL: 'Il controllo anti-robot non è riuscito: riprova.',
  MISSING_RECAPTCHA_TOKEN: 'Il controllo anti-robot non è riuscito: riprova.',
  USER_DISABLED: 'Questo account è stato disattivato.', OPERATION_NOT_ALLOWED: 'L\'accesso col telefono non è ancora attivo.',
  REJECTED_CREDENTIAL: 'Questo numero è già usato da un altro account.', CREDENTIAL_TOO_OLD_LOGIN_AGAIN: 'Esci e rientra, poi riprova.'
};
function errAcc(m) { m = String(m || ''); return ERR_ACC[m.split(' ')[0].split(':')[0]] || 'Accesso non riuscito (' + m + ').'; }
async function chiamaAuth(metodo, corpo) {
  if (!FIREBASE_API_KEY) throw new Error('L\'accesso non è ancora attivo in questa versione dell\'app.');
  const r = await fetch(URL_AUTH + metodo + '?key=' + FIREBASE_API_KEY, corpo ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) } : {});
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(errAcc(j.error && j.error.message));
  return j;
}
function salvaAcc(j, metodo) {
  const prima = io().id;
  ACC = { uid: j.localId, idToken: j.idToken, refreshToken: j.refreshToken, scad: Date.now() + (+j.expiresIn || 3600) * 1000, tel: j.phoneNumber || '', email: j.email || '', metodo };
  LS.set('rj.acc', ACC);
  if (PROPRIETARI.indexOf(ACC.uid) >= 0) LS.set('rj.proprietario', true);
  migraIdentita(prima, ACC.uid);
}
// Le scelte fatte prima dell'accesso passano all'account.
function migraIdentita(da, a) {
  const x = io(); x.id = a; LS.set('rj.io', x);
  if (!da || da === a) return;
  const nuova = {};
  Object.keys(coda).forEach((k) => {
    let v = coda[k]; const p = k.split('/');
    if (p[p.length - 1] === da) p[p.length - 1] = a;
    if (v && typeof v === 'object' && v.autore && v.autore.id === da) v = Object.assign({}, v, { autore: Object.assign({}, v.autore, { id: a }) });
    nuova[p.join('/')] = v;
  });
  coda = nuova; LS.set('rj.grCoda', coda); GRV = null;
}
async function tokenAcc() {
  if (!ACC) return '';
  if (ACC.scad - 60000 > Date.now()) return ACC.idToken;
  const r = await fetch('https://securetoken.googleapis.com/v1/token?key=' + FIREBASE_API_KEY, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'grant_type=refresh_token&refresh_token=' + encodeURIComponent(ACC.refreshToken) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { if (r.status === 400) { ACC = null; LS.del('rj.acc'); } throw new Error('L\'accesso è scaduto: entra di nuovo.'); }
  ACC = Object.assign({}, ACC, { idToken: j.id_token, refreshToken: j.refresh_token, scad: Date.now() + (+j.expires_in || 3600) * 1000 });
  LS.set('rj.acc', ACC); return ACC.idToken;
}
// Ospite: chi apre il link d'invito vede i programmi del gruppo senza nome né PIN (accesso anonimo di Firebase,
// da attivare nella console). Nome e PIN servono solo per modificare un programma o dire "Ci sto".
let OSP = LS.get('rj.osp', null);
function membro() { return !!(ACC && codiceGruppo()); }
async function diventaOspite() {
  if (ACC || OSP || !FIREBASE_API_KEY || diventaOspite.inCorso) return;
  if (Date.now() - LS.get('rj.ospNo', 0) < 6 * 3600000) return; // accesso anonimo non attivo: si riprova più tardi
  diventaOspite.inCorso = true;
  try { const j = await chiamaAuth('accounts:signUp', { returnSecureToken: true }); OSP = { uid: j.localId, idToken: j.idToken, refreshToken: j.refreshToken, scad: Date.now() + (+j.expiresIn || 3600) * 1000 }; LS.set('rj.osp', OSP); grSincronizza(); }
  catch (e) { LS.set('rj.ospNo', Date.now()); }
  diventaOspite.inCorso = false;
}
async function tokenLettura() {
  if (ACC) return tokenAcc();
  if (!OSP) return '';
  if (OSP.scad - 60000 > Date.now()) return OSP.idToken;
  const r = await fetch('https://securetoken.googleapis.com/v1/token?key=' + FIREBASE_API_KEY, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'grant_type=refresh_token&refresh_token=' + encodeURIComponent(OSP.refreshToken) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { OSP = null; LS.del('rj.osp'); throw new Error('Accesso ospite scaduto.'); }
  OSP = Object.assign({}, OSP, { idToken: j.id_token, refreshToken: j.refresh_token, scad: Date.now() + (+j.expires_in || 3600) * 1000 }); LS.set('rj.osp', OSP); return OSP.idToken;
}
// Per modificare un programma o dire "Ci sto": se manca, si chiede nome e PIN nel foglio in basso.
// 10/12: nome e PIN tolti. Gli ospiti guardano soltanto; programmi, posti e note li cambia solo l'admin.
function chiediAccount(perche) {
  if (!superadmin()) { agFoglio('<h3>Solo per l\'organizzatore</h3><p>Programmi e posti li prepara l\'organizzatore del viaggio: qui puoi guardarli.</p><div class="fila" style="margin-top:12px"><button class="btn chiaro" data-az="agChiudi" data-forza="1">Chiudi</button></div>'); return false; }
  if (membro()) return true;
  if (!codiceGruppo()) { agFoglio('<h3>Serve il link d\'invito</h3><p>Per ' + esc(perche) + ' apri il link d\'invito del gruppo WhatsApp del viaggio, poi scegli nome e PIN.</p>' + htmlIncollaInvito() + '<div class="fila" style="margin-top:12px"><button class="btn chiaro" data-az="agChiudi" data-forza="1">Chiudi</button></div>'); return false; }
  const inv = LS.get('rj.invitoT', '');
  agFoglio('<h3>Scegli nome e PIN</h3>' + htmlEntraConNome(codiceGruppo(), 'Per ' + perche + ' serve un nome: è quello che vedono gli altri. Se sei già iscritto, scrivi il tuo nome e il tuo PIN.', inv) + '<div class="fila" style="margin-top:8px"><button class="btn chiaro" data-az="agChiudi" data-forza="1">Non adesso</button></div>');
  return false;
}
function esciAccount() { ACC = null; SMS = null; LS.del('rj.acc'); LS.del('rj.pin'); statoGr = { fase: 'fermo', errore: '', ultima: 0 }; }

// reCAPTCHA invisibile: Firebase lo richiede prima di mandare un SMS. Il bollino di Google è nascosto (c'è la dicitura nel modulo)
// e il widget si toglie appena l'SMS è partito; per un nuovo invio se ne crea uno nuovo.
let recaptchaId = null, recaptchaAttesa = null;
function togliRecaptcha() { const b = $('#rcBox'); if (b) b.remove(); recaptchaId = null; }
function caricaRecaptcha() {
  return new Promise((ok, ko) => {
    if (window.grecaptcha && grecaptcha.render) return ok();
    window.__recaptchaPronto = () => ok();
    const s = document.createElement('script'); s.src = 'https://www.google.com/recaptcha/api.js?onload=__recaptchaPronto&render=explicit&hl=it';
    s.onerror = () => ko(new Error('Rete non raggiungibile.')); document.head.appendChild(s);
  });
}
async function tokenRecaptcha() {
  const { recaptchaSiteKey } = await chiamaAuth('recaptchaParams');
  await caricaRecaptcha();
  let box = $('#rcBox'); if (!box) { box = document.createElement('div'); box.id = 'rcBox'; document.body.appendChild(box); }
  return new Promise((ok, ko) => {
    recaptchaAttesa = { ok, ko };
    if (recaptchaId === null) recaptchaId = grecaptcha.render(box, { sitekey: recaptchaSiteKey, size: 'invisible', callback: (t) => { const a = recaptchaAttesa; recaptchaAttesa = null; if (a) a.ok(t); }, 'expired-callback': () => {}, 'error-callback': () => { const a = recaptchaAttesa; recaptchaAttesa = null; if (a) a.ko(new Error('Il controllo anti-robot non è riuscito: riprova.')); } });
    grecaptcha.execute(recaptchaId);
    // se la verifica con le immagini viene chiusa senza risposta, dopo 2 minuti si sblocca il pulsante
    setTimeout(() => { const x = recaptchaAttesa; if (x) { recaptchaAttesa = null; x.ko(new Error('Controllo anti-robot non completato: riprova.')); } }, 120000);
  });
}
function normTel(v) {
  let s = String(v || '').replace(/[\s.\-()/]/g, '');
  if (s.startsWith('00')) s = '+' + s.slice(2);
  if (!s.startsWith('+') && /^3\d{8,9}$/.test(s)) s = '+39' + s;   // cellulare italiano senza prefisso
  return s;
}
function htmlAccesso(perche) {
  if (!FIREBASE_API_KEY) return '<p class="tenue">L\'accesso non è ancora attivo: aggiorna l\'app tra qualche giorno.</p>';
  let h = '<div class="accesso"><p>' + esc(perche) + '</p>';
  if (!SMS) h += '<label>Numero di cellulare<input id="fTel" type="tel" inputmode="tel" autocomplete="tel" placeholder="+39 333 1234567"></label>' +
    '<p class="tenue">Lo stesso di WhatsApp. Ti arriva un SMS con un codice; il numero non lo vedono gli altri.</p>' +
    '<p class="tenue piccola">Protetto da reCAPTCHA di Google: valgono le <a href="https://policies.google.com/privacy" target="_blank" rel="noopener">norme sulla privacy</a> e i <a href="https://policies.google.com/terms" target="_blank" rel="noopener">termini di servizio</a> di Google.</p>' +
    '<p class="err" id="errAcc" hidden></p><div class="azioni larghe"><button class="btn" data-az="accSms">Mandami il codice</button></div>';
  else h += '<p>Codice mandato a <b>' + esc(SMS.tel) + '</b>.</p><label>Codice dell\'SMS<input id="fCodice" inputmode="numeric" autocomplete="one-time-code" maxlength="8"></label>' +
    '<p class="err" id="errAcc" hidden></p><div class="azioni larghe"><button class="btn" data-az="accCodice">Entra</button><button class="btn chiaro" data-az="accAltro">Cambia numero</button></div>';
  return h + '</div>';
}
// Dopo l'accesso: se c'è un invito in sospeso si entra nel gruppo, altrimenti si ridisegna.
async function dopoAccesso() {
  const inv = LS.get('rj.invito', '');
  if (inv) { LS.del('rj.invito'); await entraNelGruppo(inv, io().n || ''); return; }
  await codiceAdmin(); await grSincronizza(); disegna();
}
async function azioneAccount(az, el) {
  if (['accSms', 'accCodice', 'accAltro'].indexOf(az) < 0) return false;
  const err = $('#errAcc'); if (err) err.hidden = true;
  const fn = $('#fNome'); if (fn && fn.value.trim()) { const x = io(); x.n = fn.value.trim().slice(0, 40); LS.set('rj.io', x); }
  if (az === 'accAltro') { SMS = null; disegna(); return true; }
  if (!navigator.onLine) { err.textContent = 'Serve la rete per entrare.'; err.hidden = false; return true; }
  el.disabled = true;
  try {
    if (az === 'accSms') {
      const tel = normTel($('#fTel').value);
      if (!/^\+\d{8,15}$/.test(tel)) throw new Error(ERR_ACC.INVALID_PHONE_NUMBER);
      const recaptchaToken = await tokenRecaptcha();
      const j = await chiamaAuth('accounts:sendVerificationCode', { phoneNumber: tel, recaptchaToken });
      SMS = { tel, sessione: j.sessionInfo }; togliRecaptcha(); disegna(); const c = $('#fCodice'); if (c) c.focus();
      return true;
    }
    const code = ($('#fCodice').value || '').replace(/\D/g, '');
    if (!code) throw new Error(ERR_ACC.MISSING_CODE);
    const corpo = { sessionInfo: SMS.sessione, code };
    // Chi aveva già un account (Google o email) collega il numero allo stesso account: le scelte restano sue.
    if (ACC) corpo.idToken = await tokenAcc().catch(() => '');
    if (!corpo.idToken) delete corpo.idToken;
    const j = await chiamaAuth('accounts:signInWithPhoneNumber', corpo);
    SMS = null; salvaAcc(j, 'telefono');
    if (!superadmin()) { esciAccount(); throw new Error('Questo numero non è quello dell\'organizzatore: l\'app resta in sola lettura.'); } // 10/12: si entra solo come admin
    await dopoAccesso();
  } catch (e) { togliRecaptcha(); const er = $('#errAcc'); if (er) { er.textContent = e.message; er.hidden = false; } el.disabled = false; }
  return true;
}

/* ---------- Accesso con nome e PIN (per i partecipanti) ---------- */
// Ognuno sceglie un nome e un PIN di 4 cifre dal link d'invito. Dietro c'è un account Firebase email/password con un indirizzo
// finto costruito dal nome (nessuna email viene mai mandata); la password la gestisce Firebase, l'app non la conserva.
// Nel database: nomi/{slug} = {uid, e, n} (leggibile con il solo codice del gruppo, per ritrovare l'account dal nome).
const DOMINIO_NOMI = 'gerardo-paternoster.github.io';
function slugNome(n) { return slug(n).slice(0, 40); }
function emailNome(s, e) { return s + '.' + e + '@' + DOMINIO_NOMI; }
async function leggiPubblico(codice, percorso) {
  const r = await fetch(FIREBASE_DB.replace(/\/$/, '') + '/g2/' + encodeURIComponent(codice) + '/' + percorso + '.json');
  if (!r.ok) throw new Error('Il gruppo non risponde (' + r.status + ').');
  return r.json();
}
Object.assign(ERR_ACC, {
  WEAK_PASSWORD: 'Il PIN deve avere 4 cifre.',
  EMAIL_EXISTS: 'Questo nome è già usato: scegline un altro.',
  INVALID_LOGIN_CREDENTIALS: 'Questo nome c\'è già. Se sei tu, il PIN non è giusto; altrimenti scegli un nome diverso.',
  INVALID_PASSWORD: 'Questo nome c\'è già. Se sei tu, il PIN non è giusto; altrimenti scegli un nome diverso.',
  EMAIL_NOT_FOUND: 'Nome non trovato: controlla come l\'avevi scritto. Per iscriverti serve un link d\'invito valido.'
});
function htmlEntraConNome(codice, titolo, invito) {
  // Con un invito si propone un PIN a caso, visibile e modificabile; per rientrare il campo è vuoto.
  const pin = invito ? pinCasuale() : '';
  return '<div class="accesso"><p>' + esc(titolo) + '</p>' +
    '<label>Il tuo nome<input id="fNome" maxlength="40" value="' + esc(io().n) + '" autocomplete="nickname"></label>' +
    '<label>PIN di 4 cifre<input id="fPw" class="pin" type="' + (invito ? 'text' : 'password') + '" inputmode="numeric" pattern="[0-9]*" maxlength="4" value="' + pin + '" autocomplete="' + (invito ? 'new-password' : 'current-password') + '"></label>' +
    (invito ? '<p class="tenue">Ti proponiamo questo PIN: puoi cambiarlo. Segnatelo: serve solo se entri da un altro telefono o dopo essere uscito, e lo ritrovi in Impostazioni. Sei già iscritto? Scrivi qui il tuo PIN.</p>' : '<p class="tenue">Il PIN che hai scelto quando ti sei iscritto. Se non lo ricordi, chiedi all\'app admin.</p>') +
    '<p class="err" id="errGruppo" hidden></p><div class="azioni larghe"><button class="btn" data-az="entraNome" data-codice="' + esc(codice) + '" data-invito="' + esc(invito || '') + '">Entra</button></div></div>';
}
// PIN di 4 cifre: Firebase vuole password di almeno 6 caratteri, quindi il PIN si allunga sempre allo stesso modo.
// Il campo accetta solo 4 cifre (dal 4/12): le vecchie password di prova non si possono più scrivere.
const pinValido = (x) => /^\d{4}$/.test(x);
const pwDaPin = (x) => pinValido(x) ? 'rjpin-' + x + '-rajasthan' : x;
function pinCasuale() {
  for (;;) { const p = String(Math.floor(Math.random() * 10000)).padStart(4, '0'); if (!/^(\d)\1{3}$/.test(p) && '0123456789 9876543210'.indexOf(p) < 0) return p; }
}
async function entraConNome(codice, nome, pw, invito) {
  const s = slugNome(nome);
  if (!s) throw new Error('Scrivi un nome con almeno una lettera.');
  if (!nomeValido(nome)) throw new Error('Il nome non può contenere la barra /.');
  if (!pinValido(pw) && pw.length < 6) throw new Error(ERR_ACC.WEAK_PASSWORD);
  const reg = await leggiPubblico(codice, 'nomi/' + s);
  let j, nuovo = false, e;
  if (reg && reg.e) {
    j = await chiamaAuth('accounts:signInWithPassword', { email: emailNome(s, reg.e), password: pwDaPin(pw), returnSecureToken: true });
  } else {
    if (!invito) throw new Error('Nome non trovato: controlla come l\'avevi scritto. Per iscriverti serve un link d\'invito valido.');
    if (!invitoValido(await leggiInvito(invito))) throw new Error('Il link d\'invito è scaduto o disattivato: chiedine uno nuovo all\'app admin.');
    if (!pinValido(pw)) throw new Error(ERR_ACC.WEAK_PASSWORD);
    e = Math.random().toString(36).slice(2, 8);
    j = await chiamaAuth('accounts:signUp', { email: emailNome(s, e), password: pwDaPin(pw), returnSecureToken: true });
    nuovo = true;
  }
  salvaAcc(j, 'nome'); ACC.nome = reg && reg.n ? reg.n : nome.trim(); LS.set('rj.acc', ACC);
  if (pinValido(pw)) LS.set('rj.pin', pw); else LS.del('rj.pin');
  if (codiceGruppo() !== codice) { GR = {}; LS.set('rj.gr', GR); }
  LS.set('rj.gruppo', codice); GRV = null;
  if (nuovo) { const x = io(); x.n = nome.trim().slice(0, 40); LS.set('rj.io', x); grScrivi({ ['nomi/' + s]: { uid: ACC.uid, e, n: x.n, invito }, ['persone/' + ACC.uid]: { n: x.n, t: Date.now(), i: invito } }); }
  await grSincronizza();
  const p = (gruppo().persone || {})[ACC.uid];
  if (p && nomeValido(p.n)) { const x = io(); x.n = nomeValido(p.n); LS.set('rj.io', x); }
  OSP = null; LS.del('rj.osp');
  if (rotta.nome !== 'invito' && rotta.nome !== 'impostazioni') { agChiudi(true); toast('Ora puoi modificare i programmi' + (ciStoAttivo() ? ' e dire "Ci sto"' : '') + '.'); disegna(); return; }
  if (invito && piattaforma() !== 'installata') { LS.set('rj.benvenuto', true); location.hash = '#installa'; } else location.hash = '#viaggio';
  disegna();
}


/* ---------- Inviti (il gruppo è uno solo; l'organizzatore crea link con una scadenza) ---------- */
// inviti/{token} = {g: codice del gruppo, scade: ms (0 = senza scadenza), attivo} — leggibile da chi ha il link.
// Copia per l'elenco dell'organizzatore: g2/{codice}/meta/inviti/{token} = {scade, attivo, creato, nota}.
// Il link d'invito serve per iscriversi; chi è già iscritto può entrare anche da un link scaduto.
const FB = () => FIREBASE_DB.replace(/\/$/, '');
async function leggiInvito(t) { const r = await fetch(FB() + '/inviti/' + encodeURIComponent(t) + '.json'); if (!r.ok) throw new Error('Il gruppo non risponde (' + r.status + ').'); return r.json(); }
function invitoValido(x) { return !!(x && x.attivo && (!x.scade || x.scade > Date.now())); }
let INVITO = null; // { t, x } invito aperto
function vistaInvito(t) {
  let h;
  if (!/^[a-z2-9]{12,40}$/.test(t || '')) h = '<div class="pannello vuoto"><h3>Link d\'invito non valido</h3><p class="tenue">Chiedi un link nuovo all\'app admin.</p></div>';
  else if (!INVITO || INVITO.t !== t) {
    h = '<div class="pannello vuoto"><p class="tenue">Controllo il link…</p></div>';
    leggiInvito(t).then((x) => { INVITO = { t, x: x || null }; disegnaSePossibile(); }).catch((e) => { INVITO = { t, x: null, err: e.message }; disegnaSePossibile(); });
  } else if (!INVITO.x) h = '<div class="pannello vuoto"><h3>' + (INVITO.err ? 'Non riesco a controllare il link' : 'Link d\'invito non valido') + '</h3><p class="tenue">' + esc(INVITO.err || 'Chiedi un link nuovo all\'app admin.') + '</p></div>';
  else {
    const dentro = !!(ACC && codiceGruppo() === INVITO.x.g), ok = invitoValido(INVITO.x), inst = piattaforma() === 'installata';
    // Con un link valido si entra subito come ospite: si vedono programmi e posti del gruppo.
    if (ok && codiceGruppo() !== INVITO.x.g) { LS.set('rj.gruppo', INVITO.x.g); GR = {}; GRV = null; LS.set('rj.gr', GR); setTimeout(grSincronizza, 50); }
    if (ok) LS.set('rj.invitoT', t);
    h = '<section class="landing"><h2 class="titolone">Benvenuto nel viaggio</h2><p class="tenue date">Tutto Rajasthan, da ' + esc(fmtLungo.format(dataDa(CONT.partenza))) + ' a ' + esc(fmtLungo.format(dataDa(CONT.rientro))) + '</p>' +
      '<div class="nastro">' + notti().map((x) => arco(x.colore, 40)).join('') + '</div>' +
      '<p>Un\'app per il gruppo: calendario del viaggio, tappe con cosa vedere e mangiare, meteo, documenti prima di partire. Per ogni giorno c\'è il programma del coordinatore.</p></section>';
    h += '<h2 class="sez"><span class="num-passo">1</span>' + (dentro || ok ? 'Sei dentro' : 'Link scaduto') + '</h2><div class="pannello pieno">';
    if (dentro || ok) h += '<p>Vedi il viaggio, le tappe e i programmi. Non serve registrarsi.</p>';
    else h += '<p class="err">Questo link d\'invito non è più attivo: chiedine uno nuovo all\'organizzatore.</p>';
    h += '</div>';
    if (!inst) h += '<h2 class="sez"><span class="num-passo">2</span>Installa l\'app</h2><p class="tenue" style="margin:-4px 2px 10px">' + (dentro || ok ? 'Ora installala sul telefono.' : 'Dopo essere entrato.') + ' Le istruzioni restano in Impostazioni.</p>' + htmlIstruzioniInstalla();
    if (dentro || ok) h += '<div class="azioni larghe" style="margin-top:18px"><a class="btn" href="#viaggio">Vai al viaggio</a></div>';
  }
  return { titolo: 'Invito', html: h, indietro: '#viaggio' };
}
/* ---------- Installazione dell'app e pagina di benvenuto per chi arriva da un invito ---------- */
function piattaforma() {
  const u = navigator.userAgent || '';
  if (window.matchMedia && matchMedia('(display-mode: standalone)').matches || navigator.standalone) return 'installata';
  if (/iPhone|iPad|iPod/.test(u) || (/Macintosh/.test(u) && navigator.maxTouchPoints > 1)) return /CriOS|FxiOS|EdgiOS/.test(u) ? 'ios-altro' : 'ios';
  if (/Android/.test(u)) return /FBAN|FBAV|Instagram|WhatsApp|; wv\)/.test(u) ? 'android-app' : 'android';
  return 'computer';
}
const ISTR = {
  android: ['Android (Chrome)', [
    'Apri il link in Chrome. Se si è aperto in una finestra di WhatsApp, tocca ⋮ in alto a destra e scegli "Apri in Chrome".',
    'Tocca ⋮ in alto a destra e scegli "Installa app" oppure "Aggiungi a schermata Home", poi "Installa".',
    'Apri Tutto Rajasthan dall\'icona: sei già dentro con il tuo nome.']],
  ios: ['iPhone e iPad (Safari)', [
    'Apri il link in Safari. Se si è aperto in un\'altra app o in un altro browser, copia il link e incollalo nella barra di Safari.',
    'Tocca il pulsante Condividi (il quadrato con la freccia in su), scorri e scegli "Aggiungi alla schermata Home", poi "Aggiungi".',
    'Apri Tutto Rajasthan dall\'icona. Su iPhone l\'app installata non vede l\'accesso fatto in Safari: incolla il link d\'invito nel riquadro che trovi ed entra con lo stesso nome e lo stesso PIN.']],
  computer: ['Computer (Chrome o Edge)', [
    'Apri il link in Chrome o in Edge.',
    'Clicca l\'icona di installazione a destra nella barra degli indirizzi (uno schermo con la freccia), oppure dal menu ⋮ "Installa Tutto Rajasthan".',
    'L\'app si apre in una finestra sua ed è nel menu delle applicazioni.']]
};
function htmlIstruzioniInstalla() {
  const p = piattaforma();
  if (p === 'installata') return '<div class="pannello"><p><b>Stai già usando l\'app installata.</b> Funziona anche senza rete, dopo averla aperta una volta con la rete.</p></div>';
  const prima = p.indexOf('ios') === 0 ? 'ios' : p.indexOf('android') === 0 ? 'android' : 'computer';
  let h = '';
  if (p === 'ios-altro') h += '<p class="err">Su iPhone si installa solo da Safari: copia il link e aprilo in Safari.</p>';
  if (installa) h += '<div class="azioni larghe"><button class="btn" data-az="installa">Installa l\'app adesso</button></div>';
  const blocco = (k, aperto) => '<details class="piega istr"' + (aperto ? ' open' : '') + '><summary>' + esc(ISTR[k][0]) + '</summary><ol class="passi">' + ISTR[k][1].map((x) => '<li><div><p>' + esc(x) + '</p></div></li>').join('') + '</ol></details>';
  h += blocco(prima, true) + Object.keys(ISTR).filter((k) => k !== prima).map((k) => blocco(k, false)).join('');
  return h + '<p class="tenue" style="margin-top:10px">Installata, l\'app si apre a tutto schermo, funziona senza rete e il telefono non cancella i suoi dati.</p>';
}
// Porta d'ingresso (4/12): senza invito, accesso o ruolo di app admin l'app mostra solo questa pagina.
// I file restano pubblici su GitHub Pages: la porta tiene fuori dall'app, non nasconde i contenuti comuni.
// 10/12: "Entra come admin" è nascosto; compare toccando 7 volte di seguito la versione dell'app (vale per la sessione).
function vediAdmin() { try { return sessionStorage.getItem('rj.vediAdmin') === '1'; } catch (e) { return false; } }
let TAP_V = { n: 0, t: 0 };
document.addEventListener('click', (e) => {
  const el = e.target.closest && e.target.closest('[data-az=tapVersione]'); if (!el) return;
  const ora = Date.now(); TAP_V = ora - TAP_V.t < 1500 ? { n: TAP_V.n + 1, t: ora } : { n: 1, t: ora };
  if (TAP_V.n >= 7 && !vediAdmin()) { try { sessionStorage.setItem('rj.vediAdmin', '1'); } catch (er) { /* niente */ } TAP_V = { n: 0, t: 0 }; disegna(); setTimeout(() => { const d = $('.accesso-admin, .porta + details'); if (d) d.scrollIntoView({ block: 'center' }); }, 60); }
});
function ammesso() { return !!(proprietario() || ACC || OSP || codiceGruppo()); }
const ROTTE_LIBERE = ['invito', 'gruppo', 'installa', 'scelta'];
function vistaPorta() {
  const h = '<div class="pannello pieno porta"><h3>Serve un invito</h3><p>Quest\'app è per chi partecipa al viaggio in Rajasthan del 20 dicembre. Per entrare apri il link d\'invito che trovi nel gruppo WhatsApp del viaggio, oppure chiedilo all\'app admin.</p>' + htmlIncollaInvito() + '</div>' +
    (vediAdmin() ? '<details class="piega" open style="margin-top:14px"><summary>Entra come admin</summary>' + htmlAccesso('Accedi col tuo numero di cellulare.') + '</details>' : '') +
    '<p class="tenue versione-tap" data-az="tapVersione" style="margin-top:18px;text-align:center">Versione ' + esc(VERSIONE) + '</p>';
  return { titolo: 'Tutto Rajasthan', html: h };
}
function htmlIncollaInvito() {
  return '<label>Hai un link d\'invito? Incollalo qui<input id="fLinkInvito" inputmode="url" autocapitalize="off" autocomplete="off" spellcheck="false" placeholder="https://…#invito/…"></label><p class="err" id="errLink" hidden></p><div class="azioni"><button class="btn chiaro piccolo" data-az="apriInvito">Apri l\'invito</button></div>';
}
function vistaInstalla() {
  const benv = LS.get('rj.benvenuto', false);
  let h = '';
  if (benv) h += '<div class="pannello pieno benvenuto"><h3>Sei nel gruppo, ' + esc(io().n || '') + '</h3><p>Ultimo passo: installa l\'app sul telefono, così la apri con un tocco e funziona anche senza rete.</p></div>';
  h += '<h2 class="sez">Installa l\'app</h2>' + htmlIstruzioniInstalla();
  if (!ACC && FIREBASE_DB) h += '<h2 class="sez">Entra nel gruppo</h2><div class="pannello">' + htmlIncollaInvito() + '</div>';
  h += '<div class="azioni larghe" style="margin-top:18px"><a class="btn' + (benv ? '' : ' chiaro') + '" href="#viaggio">' + (benv ? 'Vai al viaggio' : 'Torna al viaggio') + '</a></div>';
  return { titolo: 'Installa l\'app', html: h, indietro: '#impostazioni', dopo() { if (benv) LS.del('rj.benvenuto'); } };
}
async function azioneInstalla(az, el) {
  if (az === 'apriInvito') {
    const v = ($('#fLinkInvito').value || '').trim(), m = /#invito\/([a-z2-9]{12,40})/.exec(v) || /^([a-z2-9]{12,40})$/.exec(v), err = $('#errLink');
    if (!m) { err.textContent = 'Non sembra un link d\'invito: copialo intero dal messaggio di WhatsApp.'; err.hidden = false; return true; }
    location.hash = '#invito/' + m[1]; return true;
  }
  return false;
}

function linkInvito(t) { return location.origin + location.pathname + '#invito/' + t; }
const DURATE = [['1', '24 ore'], ['3', '3 giorni'], ['7', '7 giorni'], ['partenza', 'Fino alla partenza (20 dicembre)'], ['0', 'Senza scadenza']];
function scadenzaDa(v) { if (v === '0') return 0; if (v === 'partenza') return new Date(2026, 11, 20, 23, 59).getTime(); return Date.now() + (+v) * 86400000; }
function htmlInviti(g) {
  const inv = (g.meta && g.meta.inviti) || {}, pers = g.persone || {};
  let h = '<h2 class="sez">Link d\'invito</h2><section class="pannello pieno"><p>Il gruppo è uno solo. Chi apre un link valido si iscrive con nome e PIN; dopo la scadenza il link serve solo a chi è già iscritto per entrare da un altro telefono.</p>';
  h += '<div class="riga-adm"><select id="fDurata" aria-label="Validità del link">' + DURATE.map(([k, n]) => '<option value="' + k + '"' + (k === '7' ? ' selected' : '') + '>' + n + '</option>').join('') + '</select><button class="btn piccolo" data-az="admNuovoInvito">Crea un link</button></div>';
  h += '<label>Nota (facoltativa)<input id="fNotaInvito" maxlength="60" placeholder="Es. gruppo WhatsApp del viaggio"></label><p class="tenue" id="msgGruppo"></p>';
  const lista = Object.entries(inv).filter(([, x]) => x).sort((a, b) => (b[1].creato || 0) - (a[1].creato || 0));
  if (lista.length) h += '<ul class="adm-lista">' + lista.map(([t, x]) => {
    const ok = invitoValido(x), quanti = Object.values(pers).filter((p) => p && p.i === t).length;
    const stato = !x.attivo ? 'disattivato' : x.scade && x.scade <= Date.now() ? 'scaduto' : x.scade ? 'valido fino al ' + fmtOra.format(new Date(x.scade)) : 'valido, senza scadenza';
    return '<li><div class="adm-testa"><b>' + esc(x.nota || 'Link del ' + fmtOra.format(new Date(x.creato || 0))) + '</b> <span class="et' + (ok ? '' : ' pericolo-t') + '">' + esc(stato) + '</span></div><p class="tenue">' + quanti + (quanti === 1 ? ' iscrizione' : ' iscrizioni') + ' con questo link</p>' +
      '<p class="comandi"><button class="link-btn" data-az="admCondividi" data-t="' + esc(t) + '">Condividi o copia</button><button class="link-btn" data-az="admProlunga" data-t="' + esc(t) + '">+7 giorni</button><button class="link-btn" data-az="admAttiva" data-t="' + esc(t) + '">' + (x.attivo ? 'Disattiva' : 'Riattiva') + '</button><button class="link-btn pericolo-t" data-az="admEliminaInvito" data-t="' + esc(t) + '">Elimina</button></p></li>';
  }).join('') + '</ul>';
  else h += '<p class="tenue">Ancora nessun link.</p>';
  return h + '</section>';
}
async function condividiLink(link) {
  const msg = $('#msgGruppo'), testo = 'L\'app del nostro viaggio in Rajasthan: apri il link, scegli nome e PIN e installala.';
  try { if (navigator.share) { await navigator.share({ title: 'Tutto Rajasthan, gruppo di viaggio', text: testo, url: link }); return; } } catch (x) { if (x && x.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(testo + ' ' + link); if (msg) msg.textContent = 'Link copiato: incollalo nel gruppo WhatsApp.'; } catch (x) { if (msg) msg.textContent = link; }
}
async function scriviInvito(t, x) {
  // inviti/{t} è fuori dal ramo del gruppo: si scrive a parte, col token dell'organizzatore.
  const tok = await tokenAcc();
  const r = await fetch(FB() + '/inviti/' + encodeURIComponent(t) + '.json?auth=' + encodeURIComponent(tok), x ? { method: 'PUT', body: JSON.stringify({ g: codiceGruppo(), scade: x.scade, attivo: x.attivo }) } : { method: 'DELETE' });
  if (!r.ok) throw new Error('Il database ha rifiutato il link (' + r.status + '): vanno aggiornate le regole.');
}
// L'organizzatore ritrova il codice del gruppo su un dispositivo nuovo: admin/gruppo, leggibile solo da lui.
// Il gruppo è uno solo e il suo codice sta in admin/gruppo, leggibile e scrivibile solo dall'organizzatore.
// Se non c'è ancora lo genera l'app la prima volta; su ogni altro dispositivo dell'organizzatore lo ritrova da lì.
// REC.fase: '' (da fare), 'cerco', 'errore'.
let REC = { fase: '', errore: '' };
async function codiceAdmin() {
  if (!superadmin()) return;
  if (!navigator.onLine) { if (!codiceGruppo()) { REC = { fase: 'errore', errore: 'Serve la rete per aprire il gruppo la prima volta su questo dispositivo.' }; disegnaSePossibile(); } return; }
  if (REC.fase === 'cerco') return;
  const senza = !codiceGruppo();
  if (senza) REC = { fase: 'cerco', errore: '' };
  try {
    const tok = await tokenAcc(), u = FB() + '/admin/gruppo.json?auth=' + encodeURIComponent(tok);
    const r = await fetch(u);
    if (!r.ok) throw new Error('Il database non lascia leggere il gruppo all\'app admin (errore ' + r.status + '): nelle regole di Firebase va aggiunto il ramo "admin", leggibile e scrivibile solo dal tuo account.');
    let c = await r.json();
    if (!c) {
      c = codiceGruppo() || nuovoCodice();
      const w = await fetch(u, { method: 'PUT', body: JSON.stringify(c) });
      if (!w.ok) throw new Error('Il database non lascia salvare il gruppo (errore ' + w.status + '): nelle regole di Firebase va aggiunto il ramo "admin", leggibile e scrivibile solo dal tuo account.');
    }
    REC = { fase: '', errore: '' };
    if (c !== codiceGruppo()) { LS.set('rj.gruppo', c); GR = {}; GRV = null; LS.set('rj.gr', GR); await grSincronizza(); }
    if (senza) disegnaSePossibile();
  } catch (e) { if (senza) { REC = { fase: 'errore', errore: e.message || 'Non riesco a raggiungere il database.' }; disegnaSePossibile(); } }
}
function htmlSenzaGruppo() {
  if (REC.fase !== 'errore') { if (REC.fase === '') codiceAdmin(); return '<div class="pannello vuoto"><p class="tenue">Apro il gruppo…</p></div>'; }
  return '<section class="pannello pieno"><h3>Non riesco ad aprire il gruppo</h3><p class="err">' + esc(REC.errore) + '</p><div class="azioni"><button class="btn chiaro piccolo" data-az="admRiprova">Riprova</button></div></section>';
}

/* ---------- Amministrazione del gruppo (solo superadmin) ---------- */
let ADM = { rinomina: '', unisci: '' };
function vistaAdmin() {
  if (!superadmin()) return { titolo: 'Amministrazione', html: '<div class="pannello vuoto"><h3>Solo per l\'app admin</h3><p class="tenue">Questa sezione la vede solo chi gestisce il gruppo.</p></div>', indietro: '#impostazioni' };
  const g = gruppo(), pers = g.persone || {}, nomi = g.nomi || {}, voti = g.voti || {}, prop = g.proposte || {}, posti = g.posti || {}, blocc = (g.meta && g.meta.bloccati) || {};
  if (!codiceGruppo()) return { titolo: 'Amministrazione', html: htmlSenzaGruppo(), indietro: '#impostazioni' };
  let h = htmlInviti(g);
  const lista = Object.entries(pers).filter(([, p]) => p).sort((a, b) => (a[1].t || 0) - (b[1].t || 0));
  h += '<h2 class="sez">Partecipanti (' + lista.length + ')</h2><section class="pannello pieno"><ul class="adm-lista">';
  lista.forEach(([uid, p]) => {
    const login = Object.entries(nomi).find(([, x]) => x && x.uid === uid);
    const nv = Object.values(voti).filter((d) => d && d[uid]).length, np = Object.values(prop).filter((x) => x && x.autore && x.autore.id === uid).length, nq = Object.values(posti).filter((x) => x && !x.cancellato && x.autore && x.autore.id === uid).length;
    const io_ = uid === io().id, bl = !!blocc[uid];
    h += '<li><div class="adm-testa"><b>' + esc(p.n || '(senza nome)') + '</b>' + (io_ ? ' <span class="et">tu</span>' : '') + (bl ? ' <span class="et pericolo-t">bloccato</span>' : '') + (PROPRIETARI.indexOf(uid) >= 0 ? ' <span class="et">organizzatore</span>' : '') + '</div>';
    h += '<p class="tenue">' + (login ? 'Entra col nome "' + esc(login[1].n) + '"' : PROPRIETARI.indexOf(uid) >= 0 ? 'Entra col telefono' : 'Senza nome per entrare') + (p.t ? ' · iscritto il ' + esc(fmtOra.format(new Date(p.t))) : '') + (p.v ? ' · visto il ' + esc(fmtOra.format(new Date(p.v))) : '') + '</p>';
    h += '<p class="tenue">' + nv + ' voti · ' + np + ' proposte · ' + nq + ' posti aggiunti</p>';
    if (ADM.rinomina === uid) h += '<div class="riga-adm"><input id="fAdmNome" maxlength="40" value="' + esc(p.n || '') + '" aria-label="Nuovo nome"><button class="btn piccolo" data-az="admRinominaOk" data-uid="' + esc(uid) + '">Salva</button></div>';
    else if (ADM.unisci === uid) h += '<div class="riga-adm"><select id="fAdmUnisci" aria-label="Unisci a">' + lista.filter(([u]) => u !== uid).map(([u, q]) => '<option value="' + esc(u) + '">' + esc(q.n || u) + '</option>').join('') + '</select><button class="btn piccolo" data-az="admUnisciOk" data-uid="' + esc(uid) + '">Unisci</button></div><p class="tenue">Voti, proposte e posti di ' + esc(p.n) + ' passano alla persona scelta; poi ' + esc(p.n) + ' sparisce dall\'elenco.</p>';
    h += '<p class="comandi"><button class="link-btn" data-az="admRinomina" data-uid="' + esc(uid) + '">Rinomina</button>' +
      (io_ ? '' : '<button class="link-btn" data-az="admUnisci" data-uid="' + esc(uid) + '">Unisci a…</button>' +
        (login ? '<button class="link-btn" data-az="admLibera" data-uid="' + esc(uid) + '">PIN dimenticato</button>' : '') +
        '<button class="link-btn" data-az="admBlocca" data-uid="' + esc(uid) + '">' + (bl ? 'Sblocca' : 'Blocca') + '</button><button class="link-btn pericolo-t" data-az="admRimuovi" data-uid="' + esc(uid) + '">Rimuovi</button>') + '</p></li>';
  });
  h += '</ul><ul class="punti tenue nota"><li><b>PIN dimenticato</b>: il nome torna libero; la persona rientra dal link con lo stesso nome e un PIN nuovo, poi qui "Unisci a…" passa voti e proposte dal vecchio al nuovo.</li><li><b>Rimuovi</b>: toglie la persona e i suoi voti; proposte e posti restano.</li><li><b>Blocca</b>: non può più vedere né scrivere.</li></ul></section>';
  const np = Object.values(g.programmi || {}).reduce((n, d) => n + Object.keys(d || {}).length, 0);
  h += '<h2 class="sez">Programmi del giorno</h2><section class="pannello pieno"><p class="tenue">' + (np ? np + (np === 1 ? ' programma pubblico.' : ' programmi pubblici.') : 'Nessun programma pubblico: tutti vedono quello del coordinatore.') + '</p>' +
    '<p class="tenue">Li vedono tutti solo quando li rendi pubblici; gli altri partecipanti guardano soltanto.</p></section>';
  return { titolo: 'Amministrazione', html: h, indietro: '#impostazioni' };
}
async function azioneAdmin(az, el) {
  if (!az.startsWith('adm')) return false;
  if (!superadmin()) return true;
  if (az === 'admAzzeraAgenda') { chiediConferma('Riportare tutti i giorni al programma proposto dall\'app?', 'Le modifiche di tutti si perdono.', 'Riporta tutti i giorni', () => { azzeraAgenda(); toast('Tutti i giorni sono tornati al programma proposto.'); disegna(); }); return true; }
  const g = gruppo(), uid = el.dataset.uid;
  const conferma = (testo) => { if (el.dataset.conferma) return true; el.dataset.conferma = '1'; el.textContent = testo; return false; };
  if (az === 'admRiprova') { REC = { fase: '', errore: '' }; disegna(); return true; }
  if (az === 'admNuovoInvito') {
    const t = nuovoCodice().slice(0, 16), scade = scadenzaDa($('#fDurata').value), nota = $('#fNotaInvito').value.trim().slice(0, 60), msg = $('#msgGruppo');
    try { await scriviInvito(t, { scade, attivo: true }); } catch (e) { msg.textContent = e.message; return true; }
    grScrivi({ ['meta/inviti/' + t]: { scade, attivo: true, creato: Date.now(), nota } }); disegna(); condividiLink(linkInvito(t)); return true;
  }
  if (az === 'admCondividi') { condividiLink(linkInvito(el.dataset.t)); return true; }
  if (az === 'admProlunga' || az === 'admAttiva') {
    const t = el.dataset.t, x = Object.assign({}, (g.meta.inviti || {})[t]);
    if (az === 'admProlunga') { x.scade = Math.max(x.scade || Date.now(), Date.now()) + 7 * 86400000; x.attivo = true; } else x.attivo = !x.attivo;
    try { await scriviInvito(t, x); } catch (e) { $('#msgGruppo').textContent = e.message; return true; }
    grScrivi({ ['meta/inviti/' + t]: x }); disegna(); return true;
  }
  if (az === 'admEliminaInvito') {
    if (!conferma('Conferma: elimina')) return true;
    try { await scriviInvito(el.dataset.t, null); } catch (e) { $('#msgGruppo').textContent = e.message; return true; }
    grScrivi({ ['meta/inviti/' + el.dataset.t]: null }); disegna(); return true;
  }
  if (az === 'admRinomina') { ADM = { rinomina: uid, unisci: '' }; disegna(); const i = $('#fAdmNome'); if (i) i.focus(); return true; }
  if (az === 'admRinominaOk') {
    const n = $('#fAdmNome').value.trim().slice(0, 40); if (!n) return true;
    const w = { ['persone/' + uid + '/n']: n };
    Object.entries(g.proposte || {}).forEach(([k, x]) => { if (x && x.autore && x.autore.id === uid) w['proposte/' + k + '/autore/n'] = n; });
    Object.entries(g.posti || {}).forEach(([k, x]) => { if (x && x.autore && x.autore.id === uid) w['posti/' + k + '/autore/n'] = n; });
    if (uid === io().id) { const x = io(); x.n = n; LS.set('rj.io', x); }
    grScrivi(w); ADM = { rinomina: '', unisci: '' }; disegna(); return true;
  }
  if (az === 'admUnisci') { ADM = { rinomina: '', unisci: uid }; disegna(); return true; }
  if (az === 'admUnisciOk') {
    const a = $('#fAdmUnisci').value; if (!a || a === uid) return true;
    const na = ((g.persone || {})[a] || {}).n || '', w = {};
    Object.entries(g.voti || {}).forEach(([d, v]) => { if (v && v[uid]) { if (!v[a]) w['voti/' + d + '/' + a] = v[uid]; w['voti/' + d + '/' + uid] = null; } });
    Object.entries(g.proposte || {}).forEach(([k, x]) => { if (x && x.autore && x.autore.id === uid) w['proposte/' + k + '/autore'] = { id: a, n: na }; });
    Object.entries(g.posti || {}).forEach(([k, x]) => { if (x && x.autore && x.autore.id === uid) w['posti/' + k + '/autore'] = { id: a, n: na }; });
    w['persone/' + uid] = null;
    grScrivi(w); ADM = { rinomina: '', unisci: '' }; disegna(); return true;
  }
  if (az === 'admLibera') {
    if (!conferma('Conferma: libera il nome')) return true;
    const w = {}; Object.entries(g.nomi || {}).forEach(([s, x]) => { if (x && x.uid === uid) w['nomi/' + s] = null; });
    grScrivi(w); disegna(); return true;
  }
  if (az === 'admBlocca') { const bl = !!(g.meta && g.meta.bloccati && g.meta.bloccati[uid]); grScrivi({ ['meta/bloccati/' + uid]: bl ? null : true }); disegna(); return true; }
  if (az === 'admRimuovi') {
    if (!conferma('Conferma: rimuovi')) return true;
    const w = { ['persone/' + uid]: null };
    Object.entries(g.voti || {}).forEach(([d, v]) => { if (v && v[uid]) w['voti/' + d + '/' + uid] = null; });
    Object.entries(g.nomi || {}).forEach(([s, x]) => { if (x && x.uid === uid) w['nomi/' + s] = null; });
    grScrivi(w); disegna(); return true;
  }
  return true;
}

/* ---------- Sezioni personali solo per il proprietario ---------- */
function proprietario() {
  return !!(LS.get('rj.proprietario', false) || modoSync() || (ACC && PROPRIETARI.indexOf(ACC.uid) >= 0));
}
const SEZ_PERSONALI = ['liste', 'sim', 'foto'];
function aggiornaModoOspite() {
  const p = proprietario();
  if (p && !LS.get('rj.proprietario', false)) LS.set('rj.proprietario', true);
  document.body.classList.toggle('ospite', !p);
  document.body.classList.toggle('foto-si', !!(CONT && fotoAperta()));
}

/* ---------- Google Places (API New, via REST): valutazioni, posizioni, ricerca dei posti ---------- */
// Chiave limitata a Places API (New) e al dominio dell'app. Vuota = niente valutazioni né ricerca.
const PLACES_KEY = 'AIzaSyDSZS0KLCb47CP52WmQ4V8fSF2Sp0dZhrU';
const URL_PLACES = 'https://places.googleapis.com/v1/';
let GP = LS.get('rj.gp', {});
const GP_DURATA = 30 * 864e5; // i dati di Google si tengono al massimo 30 giorni
function gp(k) { const x = GP[k]; return x && Date.now() - x.t < GP_DURATA ? x : null; }
function gpSalva(k, v) { GP[k] = Object.assign({ t: Date.now() }, v); LS.set('rj.gp', GP); return GP[k]; }
async function chiamaPlaces(percorso, campi, corpo) {
  const opz = { method: corpo ? 'POST' : 'GET', headers: { 'X-Goog-Api-Key': PLACES_KEY, 'X-Goog-FieldMask': campi } };
  if (corpo) { opz.headers['Content-Type'] = 'application/json'; opz.body = JSON.stringify(corpo); }
  const r = await fetch(URL_PLACES + percorso, opz);
  if (!r.ok) throw new Error('Google Maps non risponde (' + r.status + ').');
  return r.json();
}
function vicinoA(t, raggio) { return { circle: { center: { latitude: t.lat, longitude: t.lon }, radius: raggio } }; }
async function gpLocale(t, l) {
  const k = 'l:' + t.id + ':' + l.id; if (gp(k)) return gp(k);
  let p = null;
  if (l.pid) p = await chiamaPlaces('places/' + l.pid, 'id,rating,userRatingCount,location,googleMapsUri');
  else if (l.q) { const j = await chiamaPlaces('places:searchText', 'places.id,places.rating,places.userRatingCount,places.location,places.googleMapsUri', { textQuery: l.q, maxResultCount: 1, languageCode: 'it', locationBias: vicinoA(t, 30000) }); p = j.places && j.places[0]; }
  if (!p) return gpSalva(k, { id: '' });
  return gpSalva(k, { id: p.id, r: p.rating || 0, n: p.userRatingCount || 0, c: p.location ? [p.location.latitude, p.location.longitude] : null, u: p.googleMapsUri || '' });
}
async function gpPosto(pid) {
  const k = 'p:' + pid; if (gp(k)) return gp(k);
  const p = await chiamaPlaces('places/' + pid, 'id,location');
  return gpSalva(k, { id: p.id, c: p.location ? [p.location.latitude, p.location.longitude] : null });
}
const fmtVoto = (r) => r.toFixed(1).replace('.', ',');
const fmtNum = new Intl.NumberFormat('it-IT');
function testoVoto(x) { return x && x.r ? '★ ' + fmtVoto(x.r) + ' <span class="tenue">(' + fmtNum.format(x.n) + ')</span>' : ''; }
function htmlVoto(t, l) {
  if (!PLACES_KEY || (!l.pid && !l.q)) return '';
  return '<span class="voto" data-voto="' + esc(t.id + '|' + l.id) + '">' + testoVoto(gp('l:' + t.id + ':' + l.id)) + '</span>';
}
// Dopo ogni disegno: valutazioni mancanti e posizioni dei posti aggiunti dai compagni.
let gpInCorso = false;
async function caricaDatiGoogle() {
  if (!PLACES_KEY || !navigator.onLine || gpInCorso) return;
  gpInCorso = true;
  let ridisegna = false, nuoviVoti = false;
  try {
    for (const el of document.querySelectorAll('[data-voto]')) {
      const [tid, lid] = el.dataset.voto.split('|'), t = tappa(tid), l = t && (t.locali || []).find((x) => x.id === lid);
      if (!l) continue;
      const k = 'l:' + tid + ':' + lid;
      let x = gp(k); if (!x) { nuoviVoti = true; x = await gpLocale(t, l).catch(() => null); }
      document.querySelectorAll('[data-voto="' + CSS.escape(el.dataset.voto) + '"]').forEach((e) => { e.innerHTML = testoVoto(x); });
    }
    for (const el of document.querySelectorAll('[data-gi]')) {
      const pid = el.dataset.gi, k = 'i:' + pid;
      let x = gp(k);
      if (!x) { nuoviVoti = true; try { const p = await chiamaPlaces('places/' + pid + '?languageCode=it', 'id,rating,userRatingCount,editorialSummary'); x = gpSalva(k, { r: p.rating || 0, n: p.userRatingCount || 0, s: p.editorialSummary && p.editorialSummary.text ? p.editorialSummary.text : '' }); } catch (e) { x = null; } }
      document.querySelectorAll('[data-gi="' + CSS.escape(pid) + '"]').forEach((e) => { e.innerHTML = e.closest('.vicini') ? testoVoto(x) : testoGoogle(x); });
    }
    for (const el of document.querySelectorAll('[data-posto]')) {
      const pid = el.dataset.posto;
      if (gp('p:' + pid)) continue;
      const x = await gpPosto(pid).catch(() => null);
      if (x && x.c) ridisegna = true;
    }
  } finally { gpInCorso = false; }
  if (nuoviVoti && rotta.nome === 'tappa' && LS.get('rj.ordMangia', 'luogo') !== 'luogo') ridisegna = true;
  if (ridisegna) disegnaSePossibile();
}
// Ricerca dei posti nell'editor (Autocomplete New).
let sessioneCerca = '', timerCerca = null;
// Contesto della ricerca: nella pagina di una tappa (aggiunta di un posto) o nell'editor della proposta.
const TIPI_GOOGLE = { v: null, m: ['restaurant', 'cafe', 'bakery', 'meal_takeaway', 'dessert_shop'], d: ['lodging'] };
const CERCA_DEFAULT = { v: 'cosa vedere', m: 'ristoranti', d: 'hotel e haveli' };
function contestoCerca() {
  if (rotta.nome === 'tappa' && AGG) return { tappa: tappa(AGG.tappa), tipo: AGG.tipo0, az: 'aggiungiPostoTappa' };
  if (rotta.nome === 'proponi' && BOZZA) { const g = CONT.giorni.find((x) => x.data === BOZZA.data); return { tappa: tappa(BOZZA.cercaTappa || g.tappe[0]), tipo: BOZZA.cercaTipo || 'v', az: 'aggiungiPosto' }; }
  return null;
}
async function cercaPosti(testo) {
  const box = $('#suggerimenti'); if (!box) return;
  if (!testo || testo.length < 3) { box.innerHTML = ''; return; }
  if (!navigator.onLine) { box.innerHTML = '<li class="tenue">Serve la rete per cercare su Google Maps.</li>'; return; }
  const cx = contestoCerca(); if (!cx) return;
  if (!sessioneCerca) sessioneCerca = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()));
  const corpo = { input: testo, languageCode: 'it', regionCode: 'in', locationBias: vicinoA(cx.tappa, 20000), origin: { latitude: cx.tappa.lat, longitude: cx.tappa.lon }, sessionToken: sessioneCerca };
  if (TIPI_GOOGLE[cx.tipo]) corpo.includedPrimaryTypes = TIPI_GOOGLE[cx.tipo];
  const campi = 'suggestions.placePrediction.placeId,suggestions.placePrediction.structuredFormat,suggestions.placePrediction.distanceMeters';
  try {
    let j;
    try { j = await chiamaPlaces('places:autocomplete', campi, corpo); }
    catch (e) { delete corpo.includedPrimaryTypes; j = await chiamaPlaces('places:autocomplete', campi, corpo); } // tipo non accettato: si cerca senza
    const s = (j.suggestions || []).map((x) => x.placePrediction).filter(Boolean)
      .sort((a, b) => (a.distanceMeters == null ? 1e9 : a.distanceMeters) - (b.distanceMeters == null ? 1e9 : b.distanceMeters)).slice(0, 6);
    if ($('#fCerca') && $('#fCerca').value !== testo) return;
    box.innerHTML = s.length ? s.map((p) => {
      const n = p.structuredFormat && p.structuredFormat.mainText ? p.structuredFormat.mainText.text : '', d = p.structuredFormat && p.structuredFormat.secondaryText ? p.structuredFormat.secondaryText.text : '';
      const km = p.distanceMeters != null ? fmtDist(p.distanceMeters / 1000) + ' da ' + cx.tappa.nome : '';
      return '<li><button class="sugg" data-az="' + cx.az + '" data-pid="' + esc(p.placeId) + '" data-n="' + esc(n) + '"><b>' + esc(n) + '</b><span class="tenue">' + esc([d, km].filter(Boolean).join(' · ')) + '</span></button></li>';
    }).join('') : '<li class="tenue">Nessun posto trovato.</li>';
  } catch (e) { box.innerHTML = '<li class="err">' + esc(e.message) + '</li>'; }
}
// Ricerca sulla mappa (Text Search): i risultati come segni, si tocca e si sceglie.
let RM = null; // { chiave, q, ris: [{pid, n, ind, c}], scelto, msg }
function chiaveRM() { const cx = contestoCerca(); return cx ? cx.tappa.id + '|' + cx.tipo + '|' + rotta.nome : ''; }
function htmlRicercaMappa() {
  const cx = contestoCerca(); if (!cx || !PLACES_KEY) return '';
  if (!RM || RM.chiave !== chiaveRM()) return '<div class="azioni"><button class="link-btn" data-az="apriRM">' + ICO.mappa + 'Cerca sulla mappa di ' + esc(cx.tappa.nome) + '</button></div>';
  let h = '<div class="ricerca-mappa"><div id="mappaRM" class="mappa-ed"></div>';
  if (RM.msg) h += '<p class="tenue">' + esc(RM.msg) + '</p>';
  const x = RM.ris.find((r) => r.pid === RM.scelto);
  if (x) h += '<div class="scelto"><b>' + esc(x.n) + '</b><br><span class="tenue">' + esc(x.ind || '') + '</span><div class="azioni"><button class="btn piccolo" data-az="' + cx.az + '" data-pid="' + esc(x.pid) + '" data-n="' + esc(x.n) + '">Scegli questo</button></div></div>';
  if (RM.ris.length) h += '<p class="tenue">' + RM.ris.length + ' risultati, dal più vicino al centro di ' + esc(cx.tappa.nome) + ': tocca un segno o un nome.</p><ul class="suggerimenti ris-mappa">' + RM.ris.map((r) => '<li><button class="sugg' + (r.pid === RM.scelto ? ' on' : '') + '" data-az="sceltaRM" data-pid="' + esc(r.pid) + '"><b>' + esc(r.n) + '</b><span class="tenue">' + esc(fmtDist(r.km)) + (r.ind ? ' · ' + esc(r.ind) : '') + '</span></button></li>').join('') + '</ul>';
  return h + '<div class="azioni"><button class="link-btn" data-az="chiudiRM">Chiudi la mappa</button></div></div>';
}
async function cercaSuMappa(q) {
  const cx = contestoCerca(); if (!cx) return;
  RM = { chiave: chiaveRM(), q, ris: [], scelto: '', msg: 'Cerco…' }; disegnaSePossibile();
  const corpo = { textQuery: (q || CERCA_DEFAULT[cx.tipo]) + ' ' + cx.tappa.nome, languageCode: 'it', regionCode: 'in', maxResultCount: 20, locationBias: vicinoA(cx.tappa, 15000) };
  if (TIPI_GOOGLE[cx.tipo]) corpo.includedType = TIPI_GOOGLE[cx.tipo][0];
  try {
    let j;
    try { j = await chiamaPlaces('places:searchText', 'places.id,places.displayName,places.formattedAddress,places.location', corpo); }
    catch (e) { delete corpo.includedType; j = await chiamaPlaces('places:searchText', 'places.id,places.displayName,places.formattedAddress,places.location', corpo); }
    RM.ris = (j.places || []).filter((p) => p.location).map((p) => { const c = [p.location.latitude, p.location.longitude]; return { pid: p.id, n: p.displayName ? p.displayName.text : '', ind: p.formattedAddress || '', c, km: distanzaKm([cx.tappa.lat, cx.tappa.lon], c) }; }).sort((a, b) => a.km - b.km);
    RM.msg = RM.ris.length ? '' : 'Nessun risultato: prova a scrivere qualcosa nella ricerca e riapri la mappa.';
  } catch (e) { RM.msg = e.message; }
  disegnaSePossibile();
}
let MAPPA_RM = null;
async function montaRicercaMappa() {
  const box = $('#mappaRM'); if (!box || !RM) return;
  try { await caricaMaps(); } catch (e) { box.innerHTML = '<p class="tenue">La mappa non si è caricata.</p>'; return; }
  if (!document.body.contains(box)) return;
  const cx = contestoCerca(); if (!cx) return;
  if (!MAPPA_RM) { const el = document.createElement('div'); el.className = 'mappa-g'; MAPPA_RM = { el, map: new google.maps.Map(el, { center: { lat: cx.tappa.lat, lng: cx.tappa.lon }, zoom: 13, disableDefaultUI: true, zoomControl: true, gestureHandling: 'cooperative', clickableIcons: false }), segni: [], vista: '' }; }
  box.appendChild(MAPPA_RM.el);
  MAPPA_RM.segni.forEach((x) => x.setMap(null)); MAPPA_RM.segni = [];
  const col = COLORE_TIPO[cx.tipo] || getComputedStyle(box).getPropertyValue('--citta').trim() || '#24306b';
  const bounds = new google.maps.LatLngBounds();
  RM.ris.forEach((r) => {
    const on = r.pid === RM.scelto, pos = { lat: r.c[0], lng: r.c[1] }; bounds.extend(pos);
    const m = new google.maps.Marker({ map: MAPPA_RM.map, position: pos, title: r.n, zIndex: on ? 10 : 1, icon: { path: google.maps.SymbolPath.CIRCLE, scale: on ? 11 : 7, fillColor: on ? col : '#ffffff', fillOpacity: 1, strokeColor: col, strokeWeight: 3 } });
    m.addListener('click', () => { RM.scelto = r.pid; disegna(); });
    MAPPA_RM.segni.push(m);
  });
  const vista = RM.chiave + '|' + RM.q + '|' + RM.ris.length;
  if (MAPPA_RM.vista !== vista) { if (!bounds.isEmpty()) MAPPA_RM.map.fitBounds(bounds, 30); else MAPPA_RM.map.setCenter({ lat: cx.tappa.lat, lng: cx.tappa.lon }); MAPPA_RM.vista = vista; }
}

/* ---------- Gruppo di viaggio: percorsi e voti (Firebase Realtime Database) ---------- */
// Indirizzo del database del gruppo (non è un segreto: i dati stanno sotto il codice del gruppo,
// che non compare mai nel repository). Vuoto = i voti restano su questo dispositivo.
const FIREBASE_DB = 'https://tutto-rajasthan-default-rtdb.europe-west1.firebasedatabase.app';
let GR = LS.get('rj.gr', {});          // ultima copia del gruppo scaricata
let coda = LS.get('rj.grCoda', {});    // scritture in attesa: percorso -> valore (null = cancella)
let GRV = null;                        // copia + coda, ricalcolata quando serve
let statoGr = { fase: 'fermo', errore: '', ultima: LS.get('rj.grUltima', 0) };
let grInCorso = false, timerGr = null;
let BOZZA = null;                      // proposta in scrittura

function io() {
  let x = LS.get('rj.io', null);
  if (!x || !x.id) { x = { id: 'p' + Math.random().toString(36).slice(2, 12), n: '' }; LS.set('rj.io', x); }
  return x;
}
function codiceGruppo() { return LS.get('rj.gruppo', ''); }
function nuovoCodice() {
  const a = 'abcdefghjkmnpqrstuvwxyz23456789', b = new Uint8Array(20);
  crypto.getRandomValues(b); return Array.from(b, (x) => a[x % a.length]).join('');
}
function impostaIn(o, percorso, val) {
  const p = percorso.split('/'); let x = o;
  for (let i = 0; i < p.length - 1; i++) {
    if (x[p[i]] == null || typeof x[p[i]] !== 'object') { if (val === null) return; x[p[i]] = {}; }
    x = x[p[i]];
  }
  if (val === null) delete x[p[p.length - 1]]; else x[p[p.length - 1]] = val;
}
function gruppo() {
  if (!GRV) { GRV = JSON.parse(JSON.stringify(GR || {})); Object.keys(coda).forEach((k) => impostaIn(GRV, k, coda[k])); }
  return GRV;
}
function grScrivi(campi, subito) { Object.assign(coda, campi); LS.set('rj.grCoda', coda); GRV = null; clearTimeout(timerGr); timerGr = setTimeout(grSincronizza, subito ? 150 : 800); }
// Firebase rifiuta un invio con percorsi uno dentro l'altro: si fondono nel percorso più alto.
function compatta(invio) {
  const out = {};
  Object.keys(invio).forEach((k) => {
    const sopra = Object.keys(out).find((a) => k.startsWith(a + '/'));
    if (sopra) { if (out[sopra] === null || typeof out[sopra] !== 'object') out[sopra] = {}; impostaIn(out[sopra], k.slice(sopra.length + 1), invio[k]); return; }
    Object.keys(out).forEach((a) => { if (a.startsWith(k + '/')) delete out[a]; });
    out[k] = invio[k] && typeof invio[k] === 'object' ? JSON.parse(JSON.stringify(invio[k])) : invio[k];
  });
  return out;
}
function azzeramentoUnaTantum() {
  const f = 'rj.agendaAzzerata.20261203'; if (LS.get(f, false)) return;
  if (!codiceGruppo() || !ACC) { azzeraAgenda(); LS.set(f, true); return; }
  if (superadmin() && statoGr.fase === 'ok') { azzeraAgenda(); LS.set(f, true); }
}
// Alberghi del programma del coordinatore: stanno nel repository privato (alberghi.json) e non nel sito pubblico.
// Una volta sola il telefono dell'organizzatore li copia nei posti del gruppo (Firebase, visibili solo agli iscritti),
// con le notti; il blocco "Notte" di quei giorni li usa da solo.
async function caricaAlberghi() {
  const f = 'rj.alberghi.20261203';
  if (LS.get(f, false) || caricaAlberghi.inCorso || !superadmin() || statoGr.fase !== 'ok' || modoSync() !== 'github' || !navigator.onLine) return;
  caricaAlberghi.inCorso = true;
  try {
    const r = await gh('/contents/alberghi.json?ref=main');
    if (r.status === 404) { LS.set(f, true); return; }
    if (!r.ok) return;
    const j = JSON.parse(testoDaB64((await r.json()).content || '')), me = io(), w = {};
    (j.alberghi || []).forEach((h) => { if (h.id && h.tappa && h.n) w['posti/' + h.id] = { tappa: h.tappa, tipo: 'd', n: h.n, nG: h.n, pid: h.pid || '', c: h.c || null, notti: h.notti || [], nota: h.nota || '', autore: { id: me.id, n: me.n }, t: Date.now() }; });
    if (Object.keys(w).length) { grScrivi(w, true); toast('Alberghi del coordinatore aggiunti al gruppo.'); }
    LS.set(f, true);
  } catch (e) { /* si riprova alla prossima sincronizzazione */ } finally { caricaAlberghi.inCorso = false; }
}
function grUrl(tok) { return FIREBASE_DB.replace(/\/$/, '') + '/g2/' + encodeURIComponent(codiceGruppo()) + '.json?auth=' + encodeURIComponent(tok); }
async function grSincronizza() {
  if (FIREBASE_DB && codiceGruppo() && !ACC && !OSP) { diventaOspite(); return; }
  if (!FIREBASE_DB || !codiceGruppo() || !(ACC || OSP) || grInCorso || !navigator.onLine) return;
  grInCorso = true; statoGr.fase = 'sync';
  try {
    const tok = await tokenLettura();
    // Una spunta su una voce del gruppo cancellata nel frattempo verrebbe rifiutata e bloccherebbe tutte le altre scritture.
    Object.keys(coda).forEach((k) => { const m = /^cose\/([^/]+)\/fatti\//.exec(k); if (m && !/^b-/.test(m[1]) && !((GR.cose || {})[m[1]]) && !coda['cose/' + m[1]]) delete coda[k]; });
    const invio = ACC && superadmin() ? Object.assign({}, coda) : {}; // 10/12: nel gruppo scrive solo l'admin
    if (Object.keys(invio).length) {
      const r = await fetch(grUrl(tok), { method: 'PATCH', body: JSON.stringify(compatta(invio)) });
      if (!r.ok) throw new Error(r.status === 401 || r.status === 403 ? 'Non è stato possibile salvare la modifica: forse riguarda qualcosa di un altro. Se si ripete, avvisa l\'app admin.' : 'Il database ha risposto con un errore (' + r.status + ').');
      Object.keys(invio).forEach((k) => { if (JSON.stringify(coda[k]) === JSON.stringify(invio[k])) delete coda[k]; });
      LS.set('rj.grCoda', coda);
    }
    const r2 = await fetch(grUrl(tok));
    if (!r2.ok) throw new Error(r2.status === 401 || r2.status === 403 ? 'Non hai accesso al gruppo: chiedi all\'app admin.' : 'Il database ha risposto con un errore (' + r2.status + ').');
    GR = (await r2.json()) || {}; LS.set('rj.gr', GR); GRV = null;
    statoGr = { fase: 'ok', errore: '', ultima: Date.now() }; LS.set('rj.grUltima', statoGr.ultima);
    const me = ACC && (GR.persone || {})[ACC.uid];
    if (/\//.test(io().n || '')) { const x = io(); x.n = nomeValido(me && me.n); LS.set('rj.io', x); } // nome sbagliato (es. utente/repo, dall'autocompletamento del browser)
    if (me && superadmin() && Date.now() - (me.v || 0) > 3600000) { coda['persone/' + ACC.uid + '/v'] = Date.now(); LS.set('rj.grCoda', coda); GRV = null; }
  } catch (e) {
    statoGr.fase = 'errore';
    statoGr.errore = /fetch|Network|Load failed/i.test(e.message) ? 'Rete non raggiungibile: riprovo da solo.' : e.message;
  }
  grInCorso = false;
  azzeramentoUnaTantum();
  caricaAlberghi();
  if (ACC) privSincronizza();
  if (['giorno', 'itinerari', 'tappa', 'impostazioni', 'gruppo', 'viaggio', 'admin', 'dafare'].indexOf(rotta.nome) >= 0) disegnaSePossibile();
}
function nomeValido(n) { n = String(n || '').trim(); return n && !/\//.test(n) ? n.slice(0, 40) : ''; }
function salvaNome(n) {
  if (String(n || '').trim() && !nomeValido(n)) return;
  const x = io(); x.n = nomeValido(n); LS.set('rj.io', x);
  if (x.n) grScrivi({ ['persone/' + x.id]: { n: x.n, t: Date.now() } });
}

// Posti aggiunti dal gruppo a una tappa da Google Maps: posti/{id} = {tappa, tipo: 'v' (da visitare) o 'm' (per mangiare), pid, n, autore, t}.
// Percorsi di un giorno: quelli dell'app più le proposte del gruppo per quel giorno.
function percorsiDelGiorno(data) {
  const g = CONT.giorni.find((x) => x.data === data); if (!g) return [];
  const base = (CONT.percorsi || []).filter((p) => p.data === data);
  const prop = Object.entries(gruppo().proposte || {}).filter(([, p]) => p && (p.data ? p.data === data : g.tappe.indexOf(p.tappa) >= 0))
    .map(([k, p]) => Object.assign({}, p, { id: k, proposta: true }));
  return base.concat(prop.sort((a, b) => (a.t || 0) - (b.t || 0)));
}
// Un voto a testa per giorno: voti/{data}/{persona} = id del percorso.
function votoDi(data, chi) { return ((gruppo().voti || {})[data] || {})[chi || io().id] || ''; }
function votanti(data, pid) { const v = (gruppo().voti || {})[data] || {}; return Object.keys(v).filter((k) => v[k] === pid); }
function nomeDi(p) { if (p === io().id) return 'tu'; const x = (gruppo().persone || {})[p]; return x && x.n ? x.n : 'qualcuno'; }
const TIPO_LOC = { completo: 'Pasto completo', leggero: 'Leggero', entrambi: 'Leggero o completo' };
const NOME_PASTO = { colazione: 'Colazione', pranzo: 'Pranzo', cena: 'Cena', spuntino: 'Spuntino' };
function urlWiki(lingua, titolo) { return 'https://' + lingua + '.wikipedia.org/w/index.php?search=' + encodeURIComponent(titolo) + '&go=Go'; }
function linkWiki(w, prima) {
  if (!w) return '';
  const l = [];
  if (w.it) l.push('<a href="' + esc(urlWiki('it', w.it)) + '" target="_blank" rel="noopener" lang="it">italiano</a>');
  if (w.en) l.push('<a href="' + esc(urlWiki('en', w.en)) + '" target="_blank" rel="noopener" lang="en">inglese</a>');
  return '<span class="wiki">' + ICO.libro + (prima ? esc(prima) + ' ' : '') + 'Wikipedia: ' + l.join(', ') + '</span>';
}
function urlMappa(q, pid) { return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(q) + (pid ? '&query_place_id=' + encodeURIComponent(pid) : ''); }
function linkMappa(q, testo, pid) { return q ? '<a class="mappa" href="' + esc(urlMappa(q, pid)) + '" target="_blank" rel="noopener">' + ICO.mappa + esc(testo || 'Apri in Google Maps') + '</a>' : ''; }

// Una sosta è {tappa, id, t} (un posto della tappa) oppure {t, pid} (un posto di Google Maps non aggiunto alla tappa).
// Le forme vecchie {tappa, t} e {tappa, l, t} indicano le voci dell'app.
function normSosta(s) {
  if (!s || !s.tappa) return s;
  if (!s.id) s = Object.assign({}, s, { id: s.l ? idBase(s.tappa, 'm', s.l) : idBase(s.tappa, 'v', s.t) });
  const n = migra().posti[s.id];
  if (n) return Object.assign({}, s, { id: n, tappa: CONT.tappe.map((t) => t.id).filter((x) => n.startsWith('b-' + x + '-')).sort((a, b) => b.length - a.length)[0] || s.tappa });
  if (!tappa(s.tappa)) { const p = (gruppo().posti || {})[s.id]; return Object.assign({}, s, { tappa: p ? tappaAttuale(p) : migra().tappe[s.tappa] || s.tappa }); }
  return s;
}
function postoSosta(s) { s = normSosta(s); return s && s.id ? postoDa(s.tappa, s.id) : null; }
function pidSosta(s) { const p = postoSosta(s); return p ? p.pid || '' : s.pid || ''; }
function nomeSosta(s) { const p = postoSosta(s); return p ? p.n : s.t; }
function qSosta(s) { const p = postoSosta(s), t = s.tappa && tappa(s.tappa); if (p) return p.q || (p.pid ? p.n : p.n + ', ' + (t ? t.nome : '') + ', India'); return s.t; }
function coordSosta(s) { const p = postoSosta(s); if (p) return coordPosto(p); if (s.pid) { const x = gp('p:' + s.pid); return x && x.c ? x.c : null; } return null; }
function tipoSosta(s) { const p = postoSosta(s); return p ? p.tipo : s.cibo ? 'm' : 'v'; }
function urlPercorso(soste) {
  const v = [];
  (soste || []).forEach((s) => { const q = qSosta(s); if (!v.some((x) => x.q === q)) v.push({ q, pid: pidSosta(s) }); });
  if (!v.length) return '';
  if (v.length === 1) return urlMappa(v[0].q, v[0].pid);
  const a = v[0], b = v[v.length - 1], m = v.slice(1, -1);
  let u = 'https://www.google.com/maps/dir/?api=1&origin=' + encodeURIComponent(a.q) + '&destination=' + encodeURIComponent(b.q);
  if (a.pid) u += '&origin_place_id=' + encodeURIComponent(a.pid);
  if (b.pid) u += '&destination_place_id=' + encodeURIComponent(b.pid);
  if (m.length) { u += '&waypoints=' + encodeURIComponent(m.map((x) => x.q).join('|')); if (m.every((x) => x.pid)) u += '&waypoint_place_ids=' + encodeURIComponent(m.map((x) => x.pid).join('|')); }
  return u;
}
function distanzaKm(a, b) {
  const r = Math.PI / 180, dLa = (b[0] - a[0]) * r, dLo = (b[1] - a[1]) * r;
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLo / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}
function fmtDist(km) { return km < 1 ? Math.max(100, Math.round(km * 10) * 100) + ' m' : (km < 20 ? km.toFixed(1).replace('.', ',') : Math.round(km)) + ' km'; }
// Schema del percorso: punti numerati in proporzione, senza mappa sotto. Funziona offline.
function htmlSchema(soste) {
  const pt = (soste || []).map((s, i) => ({ n: i + 1, t: nomeSosta(s), c: coordSosta(s) })).filter((p) => p.c);
  if (pt.length < 2) return '';
  const k = Math.cos(pt[0].c[0] * Math.PI / 180);
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  pt.forEach((p) => { p.x = p.c[1] * k; p.y = -p.c[0]; x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); });
  let w = Math.max(x1 - x0, 0.003), h = Math.max(y1 - y0, 0.003);
  const W = 320, pad = 26, H = Math.round(Math.min(230, Math.max(140, (W - 2 * pad) * h / w + 2 * pad)));
  const sc = Math.min((W - 2 * pad) / w, (H - 2 * pad) / h);
  const ox = (W - sc * (x1 - x0)) / 2, oy = (H - sc * (y1 - y0)) / 2;
  pt.forEach((p) => { p.X = ox + (p.x - x0) * sc; p.Y = oy + (p.y - y0) * sc; });
  const kmPerUnit = 111.32; // gradi (già corretti per la latitudine) -> km
  const lato = (W - 2 * pad) / sc * kmPerUnit;
  const passi = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200];
  const scala = passi.filter((v) => v <= lato / 3).pop() || passi[0];
  const ls = scala / kmPerUnit * sc;
  let g = '<svg class="schema" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Schema del programma: ' + esc(pt.map((p) => p.n + ' ' + p.t).join(', ')) + '">';
  g += '<polyline points="' + pt.map((p) => p.X.toFixed(1) + ',' + p.Y.toFixed(1)).join(' ') + '" fill="none" stroke="currentColor" stroke-opacity=".45" stroke-width="2" stroke-dasharray="5 5"/>';
  pt.forEach((p) => {
    const dx = p.X > W - 110 ? -14 : 14, anc = dx < 0 ? 'end' : 'start';
    const nome = p.t.length > 22 ? p.t.slice(0, 21) + '…' : p.t;
    g += '<circle cx="' + p.X.toFixed(1) + '" cy="' + p.Y.toFixed(1) + '" r="11" fill="var(--citta)"/><text x="' + p.X.toFixed(1) + '" y="' + (p.Y + 4.5).toFixed(1) + '" text-anchor="middle" class="n">' + p.n + '</text>';
    g += '<text x="' + (p.X + dx).toFixed(1) + '" y="' + (p.Y + 4.5).toFixed(1) + '" text-anchor="' + anc + '" class="l">' + esc(nome) + '</text>';
  });
  g += '<path d="M' + (W - 14) + ' ' + (H - 34) + 'l-5 12h10z" fill="currentColor" fill-opacity=".55"/><text x="' + (W - 14) + '" y="' + (H - 38) + '" text-anchor="middle" class="s">N</text>';
  g += '<line x1="12" y1="' + (H - 12) + '" x2="' + (12 + ls).toFixed(1) + '" y2="' + (H - 12) + '" stroke="currentColor" stroke-width="2"/><text x="12" y="' + (H - 18) + '" class="s">' + fmtDist(scala) + '</text></svg>';
  return '<div class="schema-box">' + g + '<p class="tenue">Posizioni e distanze indicative, in linea d\'aria.</p></div>';
}
/* ---------- Posti: da visitare, per mangiare, per dormire ---------- */
// Le voci dell'app (data/tappe.json) sono il punto di partenza; tutto il resto sta nel database del gruppo, ramo posti:
// - posti/b-…: correzione (o cancellazione, con cancellato) di una voce dell'app con lo stesso id; solo il superadmin;
// - posti/<altro>: posto aggiunto da qualcuno del gruppo, scelto su Google Maps; lo cambia o lo toglie chi l'ha aggiunto, o il superadmin.
const TIPI_POSTO = { v: 'Da visitare', m: 'Per mangiare', d: 'Per dormire' };
const COLORE_TIPO = { m: '#c2410c', d: '#6d28d9' };
function superadmin() { return !!(ACC && PROPRIETARI.indexOf(ACC.uid) >= 0); }
function idBase(tid, tipo, chiave) { return 'b-' + tid + '-' + (tipo === 'v' ? 'v-' + slug(chiave) : 'l-' + chiave); }
const BASE = {};
function baseDi(tid) {
  const t = tappa(tid); if (!t) return [];
  if (BASE[tid] && BASE[tid].cont === CONT) return BASE[tid].l;
  const l = [];
  t.vedere.forEach((v, i) => l.push(Object.assign({}, v, { id: idBase(tid, 'v', v.t), tappa: tid, tipo: 'v', n: v.t, base: true, o: i })));
  (t.locali || []).forEach((x, i) => { const y = Object.assign({}, x, { id: idBase(tid, 'm', x.id), lid: x.id, tappa: tid, tipo: 'm', tl: x.tipo, n: x.n, base: true, o: 100 + i, vicino: (x.vicino || []).map((v) => idBase(tid, 'v', v)) }); l.push(y); });
  BASE[tid] = { cont: CONT, l }; return l;
}
function postiDi(tid, tipo) {
  const db = gruppo().posti || {}, out = [];
  baseDi(tid).forEach((b) => { const v = idVecchio(b.id), o = db[b.id] || (v && db[v] ? Object.assign({}, db[v], { tappa: tid }) : null); if (o && o.cancellato) return; out.push(o ? Object.assign({}, b, o, { id: b.id, base: true, corretto: true }) : b); });
  Object.keys(db).sort((a, b) => ((db[a] && db[a].t) || 0) - ((db[b] && db[b].t) || 0)).forEach((k) => { const p = db[k]; if (!p || p.cancellato || k.startsWith('b-') || tappaAttuale(p) !== tid) return; out.push(Object.assign({}, p, { id: k, tappa: tid })); });
  return tipo ? out.filter((p) => p.tipo === tipo) : out;
}
function postoDa(tid, id) { return tid ? postiDi(tid).find((p) => p.id === id) || null : null; }
function puoCambiare(p) { return superadmin() || (!p.base && p.autore && p.autore.id === io().id); }
function coordPosto(p) {
  if (p.c) return p.c;
  if (p.pid) { const x = gp('p:' + p.pid); if (x && x.c) return x.c; }
  if (p.lid) { const y = gp('l:' + p.tappa + ':' + p.lid); if (y && y.c) return y.c; }
  return null;
}
// Luoghi da visitare vicini a un posto per mangiare o dormire: quelli indicati nell'app, altrimenti entro 1,2 km.
function vicinoDi(p) {
  if (p.vicino && p.vicino.length) return p.vicino;
  const c = coordPosto(p); if (!c) return [];
  return postiDi(p.tappa, 'v').filter((v) => { const d = coordPosto(v); return d && distanzaKm(c, d) <= 1.2; }).map((v) => v.id);
}
function vicinoA_(tid, vid, tipo) { return postiDi(tid, tipo || 'm').filter((p) => vicinoDi(p).indexOf(vid) >= 0); }
function hrefPosto(tid, id) { return '#tappa/' + tid + '/p-' + id; }
function hrefPiatto(tid, titolo) { return '#tappa/' + tid + '/m-' + slug(titolo); }
function htmlGoogleInfo(p) {
  if (!PLACES_KEY || !p.pid) return '';
  return '<span class="voto" data-gi="' + esc(p.pid) + '">' + testoGoogle(gp('i:' + p.pid)) + '</span>';
}
function testoGoogle(x) { return x ? testoVoto(x) + (x.s ? (x.r ? '<br>' : '') + '<span class="riassunto">' + esc(x.s) + '</span>' : '') : ''; }
function autoreDi(p) { return true ? '' : '<p class="tenue nota">Aggiunto da ' + esc(p.autore && p.autore.id === io().id ? 'te' : (p.autore && p.autore.n) || 'qualcuno') + '</p>'; }
function htmlComandi(p) {
  if (!puoCambiare(p)) return '';
  return '<p class="comandi"><button class="link-btn" data-az="modPosto" data-tappa="' + esc(p.tappa) + '" data-id="' + esc(p.id) + '">Modifica</button> <button class="link-btn pericolo-t" data-az="delPosto" data-tappa="' + esc(p.tappa) + '" data-id="' + esc(p.id) + '">Elimina</button></p>';
}
function htmlTestoWiki(p) { return p.wd ? '<p class="da-wiki">' + esc(p.wd) + ' <span class="tenue">(Wikipedia' + (p.wl === 'en' ? ', in inglese' : '') + ')</span></p>' : ''; }

// In quali programmi del giorno compare ogni posto della tappa: {id del posto: [{data, id del blocco}]}.
function inProgramma(tid) {
  const m = {};
  giorniDi(tid).forEach((g) => { const d = agDati(g); if (!d) return; Object.values(d.b).forEach((x) => { const r = x.rif && normSosta(x.rif); if (r && r.tappa === tid) (m[r.id] = m[r.id] || []).push({ data: g.data, id: x.id }); }); });
  return m;
}
const ICO_CAL = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>';
// Luoghi da visitare: dettagli, mappa, Wikipedia, posti vicini (nessuna spunta "Visto").
// Luoghi da visitare (10/12): in alto quelli del programma (in ordine di giorno e ora), sotto gli altri; lista o mappa.
let VISTA_LUOGHI = 'lista';
function htmlLuoghi(t) {
  const lista = postiDi(t.id, 'v'), prog = inProgramma(t.id);
  const ordine = (x) => { const pr = prog[x.id] || []; return pr.length ? pr[0].data : '9'; };
  const nel = lista.filter((x) => (prog[x.id] || []).length).sort((a, b) => ordine(a) < ordine(b) ? -1 : ordine(a) > ordine(b) ? 1 : 0), altri = lista.filter((x) => !(prog[x.id] || []).length);
  const voce = (x) => {
    const pr = prog[x.id] || [];
    let h = '<li id="p-' + esc(x.id) + '">' + (pr.length
      ? '<a class="in-prog on" href="#itinerari/' + esc(pr[0].data) + '" data-evid="' + esc(pr[0].id) + '" title="' + esc('Nel programma del ' + pr.map((q) => fmtBreve.format(dataDa(q.data))).join(', ')) + '">' + ICO_CAL + '<span>' + esc(pr.map((q) => q.data.slice(8).replace(/^0/, '') + '/' + q.data.slice(5, 7).replace(/^0/, '')).join(' ')) + '</span></a>'
      : '<span class="in-prog" title="Non è nel programma">' + ICO_CAL + '<span>no</span></span>');
    const et = [x.dur ? 'circa ' + fmtMin(x.dur) : '', x.quando === 'tramonto' ? 'al tramonto' : x.quando === 'alba' ? 'all\'alba' : x.quando === 'sera' ? 'di sera' : ''].filter(Boolean);
    const testa = '<h3>' + esc(x.n) + '</h3>' + (x.d ? '<p>' + esc(x.d) + '</p>' : '') + (et.length ? '<span class="etichette">' + et.map((e, i) => '<span class="et' + (i === 0 && x.dur ? ' tempo' : '') + '">' + esc(e) + '</span>').join('') + '</span>' : '');
    return h + '<details class="dett"' + (x.pid && !coordPosto(x) ? ' data-posto="' + esc(x.pid) + '"' : '') + '><summary><div>' + testa + '</div>' + ICO.giu + '</summary>' + corpoLuogo(t, x) + autoreDi(x) + htmlComandi(x) + '</details></li>';
  };
  const mappa = VISTA_LUOGHI === 'mappa';
  let h = '<h2 class="sez">' + arco(t.colore, 18) + 'Cosa vedere</h2>';
  if (lista.length) h += '<div class="vista-luoghi" role="group" aria-label="Come vedere i luoghi"><button class="chip' + (mappa ? '' : ' on') + '" data-az="vistaLuoghi" data-v="lista" aria-pressed="' + !mappa + '">Lista</button><button class="chip' + (mappa ? ' on' : '') + '" data-az="vistaLuoghi" data-v="mappa" aria-pressed="' + mappa + '">Mappa</button></div>';
  h += '<div class="mappa-luoghi-box"' + (mappa ? '' : ' hidden') + '><div class="mappa-luoghi" id="mappaLuoghi" data-tappa="' + esc(t.id) + '"></div><p class="legenda-luoghi"><span class="pallino" style="background:var(--citta)"></span>Nel programma <span class="pallino altri"></span>Altri da vedere</p></div>';
  h += '<div class="lista-luoghi"' + (mappa ? ' hidden' : '') + '>';
  if (nel.length) h += '<h3 class="sotto-sez">Nel programma</h3><div class="pannello"><ul class="segni">' + nel.map(voce).join('') + '</ul></div>';
  if (altri.length) h += '<h3 class="sotto-sez">' + (nel.length ? 'Altri da vedere' : 'Da vedere') + '</h3><div class="pannello"><ul class="segni">' + altri.map(voce).join('') + '</ul></div>';
  if (!lista.length) h += '<div class="pannello"><p class="tenue">Ancora nessun luogo.</p></div>';
  h += '<div class="azioni esplora"><a class="chip" href="' + esc(urlMappa('attrazioni a ' + t.nome + ', India')) + '" target="_blank" rel="noopener">' + ICO.mappa + 'Esplora altri posti</a></div><p class="tenue" style="margin:4px 2px 0">Si apre Google Maps con i luoghi da visitare della zona.</p>';
  const agg = htmlAggiungi(t, 'v');
  return h + '</div>' + (agg ? '<div class="pannello">' + agg + '</div>' : '');
}
async function montaMappaLuoghi() {
  const box = $('#mappaLuoghi'); if (!box || box.closest('[hidden]') || box.dataset.pronta) return;
  const t = tappa(box.dataset.tappa); if (!t) return;
  if (!usaMappa()) { box.innerHTML = '<p class="tenue" style="padding:14px">La mappa serve la rete: per ora usa la lista.</p>'; return; }
  try { await caricaMaps(); } catch (e) { box.innerHTML = '<p class="tenue" style="padding:14px">La mappa non si è caricata (serve la rete).</p>'; return; }
  if (!document.body.contains(box)) return;
  box.dataset.pronta = '1'; box.innerHTML = '';
  const prog = inProgramma(t.id), bb = new google.maps.LatLngBounds(), m = new google.maps.Map(box, { disableDefaultUI: true, zoomControl: true, gestureHandling: 'greedy', clickableIcons: false });
  let n = 0;
  postiDi(t.id, 'v').forEach((x) => {
    const c = coordPosto(x); if (!c) return;
    const nel = (prog[x.id] || []).length, pos = { lat: c[0], lng: c[1] };
    const mk = new google.maps.Marker({ map: m, position: pos, title: x.n, zIndex: nel ? 2 : 1, icon: { path: google.maps.SymbolPath.CIRCLE, scale: nel ? 10 : 8, fillColor: nel ? (t.colore || '#24306b') : '#8a8f9c', fillOpacity: 1, strokeColor: '#fff', strokeWeight: 2 } });
    mk.addListener('click', () => apriPopup(t.id + '|' + x.id));
    bb.extend(pos); n++;
  });
  if (n > 1) m.fitBounds(bb, 40); else { m.setCenter(n ? bb.getCenter() : { lat: t.lat || 26.9, lng: t.lon || 75.8 }); m.setZoom(14); }
}
// Fonti degli orari (4/12): link a ogni fonte; "Google Maps" apre la scheda del luogo.
function htmlFonti(x) {
  if (!x.fonti || !x.fonti.length) return '';
  const l = x.fonti.map(([n, u]) => { const url = u || (n === 'Google Maps' ? urlMappa(x.q || x.n + ', India', x.pid) : ''); return url ? '<a href="' + esc(url) + '" target="_blank" rel="noopener">' + esc(n) + '</a>' : esc(n); });
  return ' <span class="fonti">Fonti: ' + l.join(', ') + '.</span>';
}
// Dettagli di un luogo da visitare (nella pagina della tappa e nel popup dei programmi).
function corpoLuogo(t, x) {
    const righe = (x.x || []).slice(), qt = righe.findIndex((r) => /^quanto/i.test(r[0]));
    if (x.dur) { const stima = 'Circa ' + fmtMin(x.dur) + ', il tempo che usa il programma del giorno.'; if (qt >= 0) righe.splice(qt + 1, 0, ['Tempo stimato', stima]); else righe.unshift(['Tempo di visita', stima]); }
    if (x.ideale) righe.unshift([x.quando === 'alba' ? 'Meglio all\'alba' : 'Meglio al tramonto', x.ideale]);
    if (x.orari || x.verifica) { const GG = ['la domenica', 'il lunedì', 'il martedì', 'il mercoledì', 'il giovedì', 'il venerdì', 'il sabato']; righe.push(['Orari', (x.orari ? 'Dalle ' + x.orari[0].replace(/^0/, '') + ' alle ' + x.orari[1].replace(/^0/, '') + (x.pausa ? ', chiuso dalle ' + x.pausa[0].replace(/^0/, '') + ' alle ' + x.pausa[1].replace(/^0/, '') : '') + (x.chiuso ? '; chiuso ' + x.chiuso.map((n) => GG[n]).join(' e ') : '') + '.' : '') + (x.verifica ? ' ' + x.verifica : '') + (x.fontiData ? ' Controllati il ' + fmtBreve.format(dataDa(x.fontiData)) + ': possono cambiare.' : ' Controllati a dicembre 2026: possono cambiare.')].map((q) => q.trim()).concat([htmlFonti(x)])); }
    const mangia = vicinoA_(t.id, x.id, 'm'), dorme = vicinoA_(t.id, x.id, 'd');
    return htmlFotoVoce(Object.assign({ t: x.n }, x)) +
      (righe.length ? '<dl>' + righe.map((r) => '<dt>' + esc(r[0]) + '</dt><dd>' + esc(r[1]) + (r[2] || '') + '</dd>').join('') + '</dl>' : '') + htmlTestoWiki(x) +
      (x.pid ? '<p class="riga-voto">' + htmlGoogleInfo(x) + '</p>' : '') + (x.nota ? '<p class="tenue nota">' + esc(x.nota) + '</p>' : '') +
      '<p class="riga-mappa">' + linkMappa(x.q || x.n, '', x.pid) + '</p>' + (x.w ? '<p class="riga-wiki">' + linkWiki(x.w) + '</p>' : '') +
      htmlElencoVicini(t, mangia, 'Per mangiare qui vicino') + htmlElencoVicini(t, dorme, 'Per dormire qui vicino');
}
function htmlElencoVicini(t, v, titolo) {
  if (!v.length) return '';
  return '<div class="vicini"><h4>' + titolo + '</h4><ul>' + v.map((l) => '<li><a class="nome-loc" href="' + esc(hrefPosto(t.id, l.id)) + '">' + esc(l.n) + '</a>' + (l.tl ? ' <span class="tenue">' + esc(TIPO_LOC[l.tl].toLowerCase()) + ', ' + '₹'.repeat(l.prezzo || 1) + '</span>' : '') + ' ' + htmlVotoPosto(l) + (l.cosa ? '<br>' + esc(l.cosa) : '') + '</li>').join('') + '</ul></div>';
}
function htmlVotoPosto(p) {
  if (!PLACES_KEY) return '';
  if (p.pid) return '<span class="voto" data-gi="' + esc(p.pid) + '">' + testoVoto(gp('i:' + p.pid)) + '</span>';
  if (p.lid && p.q) return '<span class="voto" data-voto="' + esc(p.tappa + '|' + p.lid) + '">' + testoVoto(gp('l:' + p.tappa + ':' + p.lid)) + '</span>';
  return '';
}
// Nomi dei piatti della tappa citati in un testo diventano link alla loro scheda (titolo intero o le prime due parole,
// per esempio "lassi" per "Lassi nel kulhad"). Restituisce l'HTML e i piatti trovati.
function chiaviPiatti(t) {
  const out = [];
  (t.mangiare || []).forEach((m) => {
    const w = m.t.split(/\s+/), k = [m.t];
    if (w.length > 2 && !/^(?:e|ed|con|di|del|della|al|alla|nel|nella|in|a)$/i.test(w[1])) k.push(w.slice(0, 2).join(' '));
    const prima = m.t.split(/\s+(?:nel|nella|e|con|di)\s+/i)[0]; if (prima !== m.t && prima.length >= 4) k.push(prima);
    k.forEach((x) => out.push({ k: x, t: m.t }));
  });
  return out.sort((a, b) => b.k.length - a.k.length);
}
function conLinkPiatti(testo, t, salta) {
  let h = esc(testo); const trovati = [];
  if (!t) return { h, trovati };
  chiaviPiatti(t).forEach(({ k, t: tit }) => {
    if (tit === salta) return;
    const re = new RegExp('(^|[^\\p{L}>])(' + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')(?![\\p{L}<])', 'iu');
    if (trovati.indexOf(tit) >= 0) return;
    // Solo nel testo fuori dai link già messi: un nome corto ("rasgulla") non deve finire dentro l'href di un altro.
    const parti = h.split(/(<a [^>]*>.*?<\/a>)/);
    for (let i = 0; i < parti.length; i += 2) {
      if (!re.test(parti[i])) continue;
      parti[i] = parti[i].replace(re, (x, a, b) => a + '<a class="link-piatto" href="' + esc(hrefPiatto(t.id, tit)) + '">' + b + '</a>');
      trovati.push(tit); break;
    }
    h = parti.join('');
  });
  return { h, trovati };
}
function htmlPostoScheda(p, dist) {
  const t = tappa(p.tappa);
  let h = '<li class="locale" id="p-' + esc(p.id) + '"' + (p.pid && !coordPosto(p) ? ' data-posto="' + esc(p.pid) + '"' : '') + '><div class="loc-testa"><b>' + esc(p.n) + '</b>' + (p.prezzo ? '<span class="prezzo" title="Prezzo indicativo">' + '₹'.repeat(p.prezzo) + '</span>' : '') + (typeof dist === 'string' && dist ? '<span class="dist-loc">' + esc(dist) + '</span>' : '') + '</div>';
  const voto = htmlVotoPosto(p);
  if (voto) h += '<p class="riga-voto">' + (p.pid ? htmlGoogleInfo(p) : voto) + '</p>';
  if (p.zona) h += '<p class="tenue">' + esc(p.zona) + '</p>';
  const citati = [];
  const conL = (x) => { const r = conLinkPiatti(x, p.tipo === 'm' || !p.tipo ? t : null); r.trovati.forEach((y) => { if (citati.indexOf(y) < 0) citati.push(y); }); return r.h; };
  if (p.cosa) h += '<p>' + conL(p.cosa) + '</p>';
  if (p.d && !p.cosa) h += '<p>' + conL(p.d) + '</p>';
  h += htmlTestoWiki(p) + htmlFotoVoce(Object.assign({ t: p.n }, p));
  if (p.tl || (p.pasti && p.pasti.length) || p.veg) h += '<span class="etichette">' + (p.tl ? '<span class="et">' + esc(TIPO_LOC[p.tl] || '') + '</span>' : '') + (p.pasti || []).map((x) => '<span class="et">' + esc(NOME_PASTO[x]) + '</span>').join('') + (p.veg ? '<span class="et">Vegetariano</span>' : '') + '</span>';
  const vic = vicinoDi(p).map((id) => postoDa(p.tappa, id)).filter(Boolean);
  if (vic.length) h += '<p class="tenue nota">Vicino a: ' + vic.map((v) => '<a href="' + esc(hrefPosto(p.tappa, v.id)) + '">' + esc(v.n) + '</a>').join(', ') + '</p>';
  if (p.nota) h += '<p class="tenue nota">' + conL(p.nota) + '</p>';
  // I piatti indicati più quelli citati nei testi (utile per i posti aggiunti dal gruppo).
  const piatti = (p.piatti || []).concat(citati.filter((x) => (p.piatti || []).indexOf(x) < 0));
  if (piatti.length && t && p.tipo !== 'd' && p.tipo !== 'v') h += '<p class="piatti-qui"><span>Piatti tipici qui:</span> ' + piatti.map((x) => '<a class="et piatto" href="' + esc(hrefPiatto(t.id, x)) + '">' + esc(x) + '</a>').join('') + '</p>';
  if (p.q || p.pid) h += '<p>' + linkMappa(p.q || p.n, '', p.pid) + (p.w ? ' ' + linkWiki(p.w) : '') + '</p>';
  return h + autoreDi(p) + htmlComandi(p) + '</li>';
}
let T_CORRENTE = null;
function htmlDoveProvarlo(t, x) {
  const v = postiDi(t.id, 'm').filter((l) => (l.piatti || []).indexOf(x.t) >= 0);
  if (!v.length) return '';
  return '<div class="vicini"><h4>Dove provarlo</h4><ul>' + v.map((l) => '<li><a class="nome-loc" href="' + esc(hrefPosto(t.id, l.id)) + '">' + esc(l.n) + '</a> <span class="tenue">' + esc(l.zona || '') + '</span> ' + htmlVotoPosto(l) + '</li>').join('') + '</ul></div>';
}
// Posizione del telefono per "Più vicini": chiesta solo quando si sceglie quell'ordine, tenuta 10 minuti.
let POS = null, posInCorso = false;
function chiediPosizione() {
  if (posInCorso || !navigator.geolocation) return;
  posInCorso = true;
  navigator.geolocation.getCurrentPosition((p) => { POS = { c: [p.coords.latitude, p.coords.longitude], t: Date.now() }; posInCorso = false; disegnaSePossibile(); },
    () => { POS = { negata: true, t: Date.now() }; posInCorso = false; disegnaSePossibile(); }, { maximumAge: 300000, timeout: 15000 });
}
function votoDi_(p) { const x = p.pid ? gp('i:' + p.pid) : (p.lid ? gp('l:' + p.tappa + ':' + p.lid) : null); return x && x.r ? x.r : 0; }
const ORD_MANGIA = [['luogo', 'Per luogo vicino'], ['vicini', 'Più vicini'], ['voto', 'Meglio valutati']];
// Tappa di passaggio: la città vicina da cui viene (campo da) o la città dove si dorme quel giorno.
function cittaVicina(t) {
  if (t.notte !== false) return null;
  const d = (t.da || []).map((x) => tappa(x) || tappa(migra().tappe[x])).find(Boolean);
  if (d && d.id !== t.id) return d;
  const g = giorniDi(t.id)[0], n = tappaDelGiorno(g);
  return n && n.id !== t.id ? n : null;
}
// Piatti di una tappa di passaggio senza piatti suoi: quelli della zona, con link alle schede della città vicina.
function htmlPiattiZona(t, z) {
  if (!z || !(z.mangiare || []).length) return '<div class="pannello"><p class="tenue" style="padding-top:12px">Nessun piatto particolare per questa sosta.</p></div>';
  // Le stesse schede della città vicina, con etichette e spunta (la spunta è quella della città: un piatto assaggiato vale ovunque).
  return '<p class="tenue intro-zona">Qui la cucina è quella della zona di <a href="#tappa/' + esc(z.id) + '">' + esc(z.nome) + '</a>: nei posti lungo la strada si trovano soprattutto i piatti più semplici.</p>' + senzaTitolo(htmlSegni(z, z.mangiare, 'm', 'Cosa mangiare', 'Assaggiato'));
}
function htmlDoveMangiare(t) {
  T_CORRENTE = t;
  const L = postiDi(t.id, 'm'), ord = LS.get('rj.ordMangia', 'luogo');
  let h = '<div class="pill-riga ord-mangia" role="group" aria-label="Come mostrare i posti">' + ORD_MANGIA.map(([k, n]) => '<button class="pill' + (k === ord ? ' on' : '') + '" data-az="ordMangia" data-v="' + k + '" aria-pressed="' + (k === ord) + '">' + n + '</button>').join('') + '</div>';
  h += '<div class="pannello">';
  if (!L.length) h += '<p class="tenue" style="padding-top:12px">Ancora nessun posto per mangiare.</p>';
  else if (ord === 'luogo') {
    // Ogni locale sotto il primo luogo da visitare a cui è vicino; gli altri in fondo.
    const messi = {};
    postiDi(t.id, 'v').forEach((v) => {
      const l = vicinoA_(t.id, v.id, 'm').filter((x) => !messi[x.id]); if (!l.length) return;
      l.forEach((x) => { messi[x.id] = 1; });
      h += '<h2>Vicino a <a href="' + esc(hrefPosto(t.id, v.id)) + '">' + esc(v.n) + '</a></h2><ul class="locali">' + l.map(htmlPostoScheda).join('') + '</ul>';
    });
    const altri = L.filter((x) => !messi[x.id]);
    if (altri.length) h += '<h2>' + (Object.keys(messi).length ? 'Altri posti' : 'Tutti i posti') + '</h2><ul class="locali">' + altri.map(htmlPostoScheda).join('') + '</ul>';
  } else if (ord === 'vicini') {
    const fresca = POS && Date.now() - POS.t < 600000;
    if (!fresca) chiediPosizione();
    const mia = fresca && POS.c, da = mia || [t.lat, t.lon];
    h += '<p class="tenue nota" style="padding-top:12px">' + (mia ? 'Distanze dalla tua posizione, in linea d\'aria.' : (POS && POS.negata ? 'Posizione non disponibile: distanze dal centro di ' + esc(t.nome) + '.' : 'Cerco la tua posizione… intanto distanze dal centro di ' + esc(t.nome) + '.')) + '</p>';
    // Senza posizione propria del locale si usa quella del luogo a cui è vicino (distanza con "circa").
    const cv = (x) => { const c = coordPosto(x); if (c) return { c, circa: false }; const v = vicinoDi(x).map((id) => postoDa(t.id, id)).find((y) => y && coordPosto(y)); return v ? { c: coordPosto(v), circa: true } : null; };
    const l = L.map((x) => { const q = cv(x); return { x, d: q ? distanzaKm(da, q.c) : Infinity, circa: q && q.circa }; }).sort((a, b) => a.d - b.d);
    h += '<ul class="locali">' + l.map((o) => htmlPostoScheda(o.x, o.d < Infinity ? (o.circa ? 'circa ' : '') + fmtDist(o.d) : '')).join('') + '</ul>';
  } else {
    const l = L.slice().sort((a, b) => votoDi_(b) - votoDi_(a));
    h += '<p class="tenue nota" style="padding-top:12px">Valutazioni di Google Maps; i posti senza valutazione sono in fondo.</p><ul class="locali">' + l.map((x) => htmlPostoScheda(x)).join('') + '</ul>';
  }
  h += '<div class="azioni esplora"><a class="chip" href="' + esc(urlMappa('ristoranti a ' + t.nome + ', India')) + '" target="_blank" rel="noopener">' + ICO.mappa + 'Esplora altri posti</a></div><p class="tenue" style="margin:4px 2px 0">Si apre Google Maps con i ristoranti della zona.</p>';
  h += htmlAggiungi(t, 'm');
  return h + '<p class="tenue nota" style="padding-bottom:14px">Prezzi indicativi: ₹ economico, ₹₹ medio, ₹₹₹ caro. Orari da verificare sul posto.' + (PLACES_KEY ? ' Valutazioni di Google Maps.' : '') + '</p></div>';
}
function htmlDoveDormire(t) {
  const L = postiDi(t.id, 'd');
  let h = '<h2 class="sez">' + arco(t.colore, 18) + 'Dove dormire</h2><div class="pannello">';
  h += L.length ? '<ul class="locali">' + L.map(htmlPostoScheda).join('') + '</ul>' : '<p class="tenue" style="padding-top:12px">Ancora nessun alloggio: aggiungi quelli che conosci.</p>';
  return h + '</div>';
}

// Aggiunta e modifica: si sceglie il posto su Google Maps, il nome si può cambiare, Wikipedia e foto si cercano da sole.
let AGG = null; // { tappa, tipo, fase: 'cerca' | 'scheda', pid, n, nota, id (modifica), info, cerco }
function htmlAggiungi(t, tipo) {
  const etich = { v: 'Aggiungi un luogo da visitare', m: 'Aggiungi un posto per mangiare', d: 'Aggiungi un posto per dormire' }[tipo];
  if (!superadmin()) return ''; // 10/12: aggiunge posti solo l'admin
  if (!AGG || AGG.tappa !== t.id || AGG.tipo0 !== tipo) return PLACES_KEY ? '<div class="azioni"><button class="chip" data-az="apriAgg" data-tappa="' + esc(t.id) + '" data-tipo="' + tipo + '">' + ICO.piu + etich + '</button></div>' : '';
  const a = AGG;
  let h = '<div class="pannello-agg" id="agg">';
  if (a.fase === 'cerca') {
    h += '<p><b>' + etich + '</b> <span class="tenue">a ' + esc(t.nome) + '</span></p><input id="fCerca" type="search" maxlength="80" placeholder="' + { v: 'Monumento, tempio, mercato…', m: 'Ristorante, caffè, dolci…', d: 'Hotel, haveli, guesthouse…' }[tipo] + '" autocomplete="off" aria-label="' + etich + '"' + (RM && RM.q ? ' value="' + esc(RM.q) + '"' : '') + '><ul id="suggerimenti" class="suggerimenti"></ul>' + htmlRicercaMappa();
  } else {
    h += '<p><b>' + (a.id ? 'Modifica' : 'Nuovo posto') + '</b>' + (a.nG && a.nG !== a.n ? ' <span class="tenue">(su Google: ' + esc(a.nG) + ')</span>' : '') + '</p>';
    h += '<label>Nome<input data-a="n" maxlength="80" value="' + esc(a.n) + '"></label>';
    h += '<label>Categoria<select data-a="tipo">' + Object.keys(TIPI_POSTO).map((k) => '<option value="' + k + '"' + (k === a.tipo ? ' selected' : '') + '>' + TIPI_POSTO[k] + '</option>').join('') + '</select></label>';
    if (a.base) h += '<label>Descrizione breve<textarea data-a="d" rows="2" maxlength="300">' + esc(a.d || '') + '</textarea></label>';
    h += '<label>Nota (facoltativa)<textarea data-a="nota" rows="2" maxlength="300" placeholder="Es. prenotare, aperto solo la sera">' + esc(a.nota || '') + '</textarea></label>';
    if (!a.base) {
      if (a.cerco) h += '<p class="tenue">Cerco su Wikipedia descrizione e foto…</p>';
      else if (a.info && (a.info.w || a.info.f)) {
        h += '<div class="anteprima"><p class="tenue">Trovato su Wikipedia:</p>' + (a.info.f ? '<img src="' + esc(a.info.f.url) + '" alt="" loading="lazy" crossorigin="anonymous">' : '') + (a.info.wd ? '<p>' + esc(a.info.wd) + '</p>' : '') + (a.info.w ? '<p>' + linkWiki(a.info.w) + '</p>' : '') +
          '<label class="riga-check"><input type="checkbox" data-a="usaInfo"' + (a.usaInfo ? ' checked' : '') + '> Usa queste informazioni</label></div>';
      } else if (a.info) h += '<p class="tenue">Su Wikipedia non ho trovato una voce per questo posto: si vedranno le informazioni di Google Maps.</p>';
    }
    if (!io().n) h += '<label>Il tuo nome, come lo vedranno gli altri<input id="fNome" maxlength="40" autocomplete="given-name"></label>';
    h += '<div class="azioni"><button class="btn piccolo" data-az="salvaPosto">' + (a.id ? 'Salva' : 'Aggiungi') + '</button>';
  }
  h += (a.fase === 'cerca' ? '<div class="azioni">' : '') + '<button class="btn chiaro piccolo" data-az="chiudiAgg">Annulla</button></div><p class="err" id="errAgg" hidden></p></div>';
  return h;
}
function aggDaCampo(el) {
  if (!AGG || !el.dataset || !el.dataset.a) return false;
  AGG[el.dataset.a] = el.type === 'checkbox' ? el.checked : el.value;
  return false;
}
function normalizza(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]+/g, ' ').split(' ').filter((x) => x.length > 2 && ['the', 'and', 'del', 'della', 'shri', 'sri'].indexOf(x) < 0); }
function somiglianza(a, b) { const x = normalizza(a), y = normalizza(b); if (!x.length || !y.length) return 0; const s = new Set(y); return x.filter((w) => s.has(w)).length / Math.min(x.length, y.length); }
// Cerca su Wikipedia una voce per il posto (vicina e con nome simile), con testo in italiano se c'è e foto di Commons.
async function arricchisci(nome, pid, t) {
  let c = null;
  try { const p = await gpPosto(pid); c = p && p.c; } catch (e) { /* senza posizione si cerca per nome */ }
  const W = 'https://en.wikipedia.org/w/api.php?origin=*&format=json&action=query&redirects=1&prop=pageimages|langlinks|coordinates&piprop=name&lllang=it&';
  const pagine = [];
  const prendi = async (q) => { try { const j = await fetch(W + q).then((r) => r.json()); Object.values((j.query && j.query.pages) || {}).forEach((p) => pagine.push(p)); } catch (e) { /* niente */ } };
  if (c) await prendi('generator=geosearch&ggsradius=2000&ggslimit=20&ggscoord=' + c[0] + '|' + c[1]);
  await prendi('generator=search&gsrlimit=5&gsrsearch=' + encodeURIComponent(nome + ' ' + t.nome));
  let best = null, bs = 0;
  pagine.forEach((p) => {
    const pc = p.coordinates && p.coordinates[0] ? [p.coordinates[0].lat, p.coordinates[0].lon] : null;
    if (c && pc && distanzaKm(c, pc) > 5) return;
    const s = somiglianza(nome, p.title);
    if (s > bs) { bs = s; best = Object.assign({ pc }, p); }
  });
  if (!best || bs < 0.6) return { trovato: false };
  const it = best.langlinks && best.langlinks[0] && best.langlinks[0]['*'];
  const info = { trovato: true, w: it ? { en: best.title, it } : { en: best.title }, c: best.pc || null };
  try {
    const lang = it ? 'it' : 'en', tit = it || best.title;
    const j = await fetch('https://' + lang + '.wikipedia.org/w/api.php?origin=*&format=json&action=query&prop=extracts&exintro=1&explaintext=1&exsentences=3&titles=' + encodeURIComponent(tit)).then((r) => r.json());
    const p = Object.values(j.query.pages)[0]; if (p && p.extract) { info.wd = p.extract.replace(/\s+/g, ' ').trim().slice(0, 500); info.wl = lang; }
  } catch (e) { /* senza testo */ }
  if (best.pageimage) {
    try {
      const j = await fetch('https://commons.wikimedia.org/w/api.php?origin=*&format=json&action=query&prop=imageinfo&iiprop=url|extmetadata&iiurlwidth=500&iiextmetadatafilter=LicenseShortName|Artist&titles=' + encodeURIComponent('File:' + best.pageimage)).then((r) => r.json());
      const p = Object.values(j.query.pages)[0], i = p && p.imageinfo && p.imageinfo[0];
      if (i && i.thumburl) { const m = i.extmetadata || {}; info.f = { url: i.thumburl, autore: ((m.Artist && m.Artist.value) || '').replace(/<[^>]+>/g, '').trim().slice(0, 80) || 'Wikimedia Commons', licenza: (m.LicenseShortName && m.LicenseShortName.value) || '', pagina: i.descriptionurl }; }
    } catch (e) { /* senza foto */ }
  }
  return info;
}
async function cercaInfo() {
  const a = AGG; if (!a || !a.pid) return;
  a.cerco = true; disegnaSePossibile();
  const t = tappa(a.tappa), info = await arricchisci(a.nG || a.n, a.pid, t).catch(() => ({ trovato: false }));
  if (AGG !== a) return;
  a.cerco = false; a.info = info; a.usaInfo = !!info.trovato; disegnaSePossibile();
}
function salvaPosto() {
  const a = AGG, err = $('#errAgg');
  const fn = $('#fNome'); if (fn && fn.value.trim()) salvaNome(fn.value);
  if (!a.n.trim()) { err.textContent = 'Il nome non può essere vuoto.'; err.hidden = false; return; }
  if (!io().n) { err.textContent = 'Scrivi il tuo nome: gli altri vedranno chi ha aggiunto il posto.'; err.hidden = false; return; }
  const me = io();
  if (a.id) {
    const p = postoDa(a.tappa, a.id); if (!p) { AGG = null; return; }
    let nuovo;
    if (p.base) { // correzione di una voce dell'app: si salva la voce intera, così resta leggibile anche da sola
      nuovo = {}; Object.keys(p).forEach((k) => { if (['base', 'corretto', 'o', 'id', 'lid', 'vicino'].indexOf(k) < 0 && p[k] !== undefined) nuovo[k] = p[k]; });
      nuovo.vicino = p.vicino || []; if (p.lid) nuovo.lid = p.lid;
      Object.assign(nuovo, { n: a.n.trim(), tipo: a.tipo, d: (a.d || '').trim(), nota: (a.nota || '').trim(), autore: { id: me.id, n: me.n }, mod: Date.now() });
    } else nuovo = Object.assign({}, gruppo().posti[a.id], { n: a.n.trim(), tipo: a.tipo, nota: (a.nota || '').trim() });
    grScrivi({ ['posti/' + a.id]: nuovo });
  } else {
    const x = { tappa: a.tappa, tipo: a.tipo, pid: a.pid, n: a.n.trim(), nG: a.nG || '', nota: (a.nota || '').trim(), autore: { id: me.id, n: me.n }, t: Date.now() };
    if (a.usaInfo && a.info && a.info.trovato) { ['w', 'f', 'wd', 'wl', 'c'].forEach((k) => { if (a.info[k]) x[k] = a.info[k]; }); }
    const nid = nuovoId();
    grScrivi({ ['posti/' + nid]: x });
    if (AG_RITORNO && AG_RITORNO.tappa === a.tappa && AG_RITORNO.tipo === a.tipo) { const r = AG_RITORNO; AG_RITORNO = null; AGG = null; sessioneCerca = ''; nelProgramma(r, nid); return; }
  }
  AGG = null; sessioneCerca = ''; disegna();
}
// Un posto appena aggiunto da Google Maps entra nel programma del giorno da cui si era partiti.
// Il posto scelto per un blocco: il nome parte da quello originale del blocco (nb), così cambiando posto non si accumula.
// "Cena" e "Pranzo" diventano "Cena da …"; un luogo da visitare in un segnaposto: "Old Bikaner: Haveli Rampuria".
function patchLuogo(it, p) {
  const k = 'b/' + it.id + '/', base = it.nb || it.n, vis = p.tipo === 'v' || p.id.indexOf('-v-') >= 0;
  const nome = it.t === 'notte' ? 'Notte da ' + p.n : /^(cena|pranzo)$/i.test(base) ? base + ' da ' + p.n : vis ? base + ': ' + p.n : base.replace(/ in hotel$/i, '') + ' da ' + p.n;
  return Object.assign({ [k + 'rif']: { tappa: p.tappa, id: p.id }, [k + 'n']: nome, [k + 'c']: coordPosto(p) || it.c || null }, it.t === 'notte' || it.nb ? {} : { [k + 'nb']: base });
}
function nelProgramma(r, id) {
  const g = CONT.giorni.find((x) => x.data === r.data), p = postoDa(r.tappa, id);
  if (!g || !p) { location.hash = '#itinerari/' + r.data; return; }
  AG.data = g.data;
  AG.ins = r.ins || null;
  const d = agDati(g), pos = posInserimento(d, r.tappa), bid = 'u' + nuovoId(); AG.ins = null;
  const blo = r.blocco && d.b[r.blocco];
  if (blo && blo.t !== 'notte') { agScrivi(g, patchLuogo(blo, p)); }
  else if (r.tipo === 'd') { if (d.b.notte) agScrivi(g, { 'b/notte/rif': { tappa: p.tappa, id: p.id }, 'b/notte/n': 'Notte da ' + p.n, 'b/notte/c': coordPosto(p) || null }); }
  else if (r.tipo === 'm') agScrivi(g, { ['b/' + bid]: Object.assign({ id: bid, t: 'pasto', n: p.n, tappa: r.tappa, rif: { tappa: p.tappa, id: p.id }, dur: 60, pos }, coordPosto(p) ? { c: coordPosto(p) } : {}) });
  else { const it = bloccoVisita(p); it.id = bid; it.tappa = r.tappa; it.pos = pos; agScrivi(g, { ['b/' + bid]: it }); }
  location.hash = '#itinerari/' + r.data;
  setTimeout(() => toast(p.n + ': aggiunto al programma.'), 300);
}
// Dall'editor della proposta: il posto scelto entra subito nella tappa, Wikipedia si cerca dopo.
function aggiungiPostoGruppo(tid, tipo, pid, n) {
  const esiste = Object.entries(gruppo().posti || {}).find(([, p]) => p && !p.cancellato && p.tappa === tid && p.pid === pid);
  if (esiste) return esiste[0];
  const base = postiDi(tid).find((p) => p.pid === pid || somiglianza(p.n, n) >= 0.99); if (base) return base.id;
  const me = io(), id = nuovoId();
  grScrivi({ ['posti/' + id]: { tappa: tid, tipo, pid, n: String(n || '').slice(0, 80), nG: String(n || '').slice(0, 80), autore: { id: me.id, n: me.n }, t: Date.now() } });
  arricchisci(n, pid, tappa(tid)).then((info) => {
    if (!info.trovato) return;
    const p = gruppo().posti && gruppo().posti[id]; if (!p) return;
    const w = {}; ['w', 'f', 'wd', 'wl', 'c'].forEach((k) => { if (info[k]) w['posti/' + id + '/' + k] = info[k]; });
    grScrivi(w); disegnaSePossibile();
  }).catch(() => {});
  return id;
}

// Tratto tra due soste: a piedi se in linea d'aria sono entro 1 km, altrimenti in pulmino.
// Tempi stimati: a piedi 4,5 km/h su un percorso del 25% più lungo della linea d'aria; in pulmino strada del 35% più lunga,
// 22 km/h in città e 45 km/h fuori. Sono stime: lo dicono i testi ("circa").
function fmtMin(m) { return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + String(m % 60).padStart(2, '0') : ''); }
function tratto(a, b) {
  if (!a || !b) return null;
  const d = distanzaKm(a, b);
  if (d <= 1) { const km = d * 1.25; return { tipo: 'piedi', km, min: Math.max(2, Math.round(km / 4.5 * 60)) }; }
  // Fuori città sulle statali si va più spediti: oltre 60 km strada +25% e 55 km/h di media, soste tecniche comprese.
  // Tarato il 30/11 su distanze e tempi stradali (Bikaner–Kolayat 51 km, Kolayat–Phalodi 119 km, Phalodi–Jaisalmer circa 165 km): oltre 30 km strada +20% e 60 km/h.
  const km = d * (d > 30 ? 1.2 : 1.35); return { tipo: 'pulmino', km, min: Math.max(5, Math.round(km / (km < 15 ? 22 : d > 30 ? 60 : 45) * 60 / 5) * 5) };
}
// Tempi di Google Maps per i tratti in pulmino (Routes API): durata prevista per quel giorno e quell'ora, col traffico tipico.
// Tenuti sul telefono come gli altri dati di Google (al massimo 30 giorni); finché non arrivano vale la stima.
const ROTTE_IN_CORSO = {};
let ROTTE_CHIEDI = false;
function chiaveRotta(a, b, data, min) { return 'r:' + a[0].toFixed(3) + ',' + a[1].toFixed(3) + '>' + b[0].toFixed(3) + ',' + b[1].toFixed(3) + '@' + data + 'T' + String(Math.floor(min / 60)).padStart(2, '0'); }
let ROTTE_ERR = '';
function trattoStrada(a, b, data, min) {
  const t = tratto(a, b); if (!t || t.tipo !== 'pulmino' || t.km < 3 || !data) return t;
  const k = chiaveRotta(a, b, data, min), x = gp(k);
  if (x && x.min) return { tipo: 'pulmino', km: x.km, min: Math.max(5, Math.round(x.min / 5) * 5), g: true };
  if (ROTTE_CHIEDI && PLACES_KEY && navigator.onLine && !ROTTE_IN_CORSO[k] && Object.keys(ROTTE_IN_CORSO).length < 12) chiediRotta(k, a, b, data, min);
  return t;
}
async function chiediRotta(k, a, b, data, min) {
  ROTTE_IN_CORSO[k] = true;
  const punto = (c) => ({ location: { latLng: { latitude: c[0], longitude: c[1] } } });
  const quando = data + 'T' + String(Math.floor(min / 60)).padStart(2, '0') + ':' + String(Math.floor(min % 60)).padStart(2, '0') + ':00+05:30';
  const prova = async (conOra) => {
    const r = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': PLACES_KEY, 'X-Goog-FieldMask': 'routes.duration,routes.distanceMeters' },
      body: JSON.stringify(Object.assign({ origin: punto(a), destination: punto(b), travelMode: 'DRIVE', languageCode: 'it' }, conOra && new Date(quando) > new Date() ? { routingPreference: 'TRAFFIC_AWARE', departureTime: quando } : {}))
    });
    const j = await r.json(); const ro = r.ok && j.routes && j.routes[0];
    if (!r.ok) ROTTE_ERR = 'Google Maps: ' + ((j.error && (j.error.status + ' ' + (j.error.message || ''))) || r.status); else if (!ro) ROTTE_ERR = 'Google Maps non ha trovato una strada.'; else ROTTE_ERR = '';
    return ro && ro.duration ? { min: parseInt(ro.duration, 10) / 60, km: (ro.distanceMeters || 0) / 1000 } : null;
  };
  try { const x = (await prova(true)) || (await prova(false)); if (x) { gpSalva(k, x); disegnaSePossibile(); } else disegnaSePossibile(); } catch (e) { ROTTE_ERR = 'Google Maps non risponde (' + (e.message || 'rete') + ').'; disegnaSePossibile(); }
  setTimeout(() => { delete ROTTE_IN_CORSO[k]; }, 60000);
}
function htmlTratto(t) {
  if (!t) return '<li class="tratto ignoto" aria-label="Spostamento"><span class="tr-ico"></span><span>Spostamento</span></li>';
  return '<li class="tratto ' + t.tipo + '"><span class="tr-ico">' + ICO[t.tipo] + '</span><span>' + (t.tipo === 'piedi' ? 'A piedi' : 'In pulmino') + ', circa ' + fmtMin(t.min) + ' <span class="tenue">(' + fmtDist(t.km) + (t.g ? ', Google Maps' : ', stima') + ')</span></span></li>';
}
// Riassunto: zone da girare a piedi (soste unite da tratti a piedi) e tratti in pulmino.
function riassuntoTratti(coords) {
  let zone = 0, pulmino = 0, minP = 0, aperta = false;
  for (let i = 1; i < coords.length; i++) {
    const t = tratto(coords[i - 1], coords[i]); if (!t) { aperta = false; continue; }
    if (t.tipo === 'piedi') { if (!aperta) { zone++; aperta = true; } } else { pulmino++; minP += t.min; aperta = false; }
  }
  if (!zone && !pulmino) return '';
  const p = [];
  if (zone) p.push(zone === 1 ? '1 zona da girare a piedi' : zone + ' zone da girare a piedi');
  if (pulmino) p.push((pulmino === 1 ? '1 tratto' : pulmino + ' tratti') + ' in pulmino, circa ' + fmtMin(minP));
  return '<p class="riassunto-tratti">' + ICO.piedi + ICO.pulmino + '<span>' + p.join(', ') + '</span></p>';
}

function htmlPercorso(p, data) {
  const me = io().id, vv = votanti(data, p.id), mio = votoDi(data) === p.id, mia = p.proposta && ((p.autore && p.autore.id === me) || superadmin());
  const t0 = tappa((p.soste || []).map((s) => s.tappa).find(Boolean) || '') || tappa((CONT.giorni.find((g) => g.data === data) || { tappe: [] }).tappe[0]);
  let h = '<article class="percorso' + (mio ? ' mio' : '') + '"' + (t0 ? stileCitta(t0) : '') + '><header><h3>' + esc(p.titolo) + '</h3>' + (p.sotto ? '<p>' + esc(p.sotto) + '</p>' : '');
  if (p.proposta) h += '<p class="autore">Proposto da ' + esc(p.autore && p.autore.id === me ? 'te' : (p.autore && p.autore.n) || 'qualcuno') + '</p>';
  const cs = (p.soste || []).map(coordSosta);
  h += riassuntoTratti(cs) + '</header>' + htmlSchema(p.soste) + '<ol class="soste">' + (p.soste || []).map((s, i) => {
    const pre = i ? htmlTratto(tratto(cs[i - 1], cs[i])) : '';
    const ps = postoSosta(s), tipo = tipoSosta(s), pid = pidSosta(s), nm = nomeSosta(s);
    const vic = ps && tipo === 'v' ? vicinoA_(s.tappa, ps.id, 'm') : [];
    const nome = ps ? '<a href="' + esc(hrefPosto(s.tappa, ps.id)) + '">' + esc(nm) + '</a>' : esc(nm);
    return pre + '<li class="sosta"' + (pid && !coordSosta(s) ? ' data-posto="' + esc(pid) + '"' : '') + '><span class="ora">' + esc(s.ora || '') + '</span><div><b><span class="num t-' + tipo + '">' + (i + 1) + '</span>' + nome + '</b>' + (tipo !== 'v' ? ' <span class="et piccola-et">' + TIPI_POSTO[tipo] + '</span>' : '') +
      ' <a class="mappa piccola" href="' + esc(urlMappa(qSosta(s), pid)) + '" target="_blank" rel="noopener" aria-label="' + esc(nm) + ' su Google Maps">' + ICO.mappa + '</a>' +
      (s.dur ? ' <span class="tenue">' + esc(s.dur) + '</span>' : '') + (s.nota ? '<p class="tenue">' + esc(s.nota) + '</p>' : '') +
      (vic.length ? '<p class="mangia-qui"><span>Per mangiare qui:</span> ' + vic.map((l) => '<a href="' + esc(hrefPosto(s.tappa, l.id)) + '">' + esc(l.n) + '</a>').join(', ') + '</p>' : '') + '</div></li>';
  }).join('') + '</ol>';
  const up = urlPercorso(p.soste);
  if (up) h += '<p class="riga-mappa percorso-mappa"><a class="mappa" href="' + esc(up) + '" target="_blank" rel="noopener">' + ICO.mappa + ((p.soste || []).length > 1 ? 'Il programma su Google Maps' : 'Apri in Google Maps') + '</a></p>';
  h += '<footer><button class="btn' + (mio ? '' : ' chiaro') + ' piccolo" data-az="vota" data-data="' + esc(data) + '" data-id="' + esc(p.id) + '" aria-pressed="' + mio + '">' + (mio ? 'Votato ✓' : 'Voto questo') + '</button>';
  h += '<span class="chi">' + (vv.length ? vv.length + (vv.length === 1 ? ' voto: ' : ' voti: ') + esc(vv.map(nomeDi).join(', ')) : 'Nessun voto') + '</span>';
  h += '<a class="link" href="#proponi/' + esc(data) + '/' + esc(p.id) + '">' + (mia ? 'Modifica' : 'Copia e cambia') + '</a></footer></article>';
  return h;
}
function htmlAvvisoGruppo() {
  if (!FIREBASE_DB) return '<p class="avviso-gr">Per ora le scelte restano su questo dispositivo.</p>';
  if (!codiceGruppo()) return '<p class="avviso-gr">Le tue scelte restano su questo dispositivo. Per sceglierle coi compagni <a href="#impostazioni">entra nel gruppo</a> o apri il link d\'invito.</p>';
  if (statoGr.fase === 'errore') return '<p class="avviso-gr err">' + esc(statoGr.errore) + '</p>';
  return '';
}
function htmlNome() {
  if (io().n) return '';
  return '<div class="pannello pieno nome-box"><label>Il tuo nome, come lo vedranno gli altri<input id="fNome" maxlength="40" autocomplete="given-name"></label><div class="azioni"><button class="btn piccolo" data-az="salvaNome">Salva</button></div></div>';
}

// Itinerario in testa ai voti in un giorno (null se nessuno ha votato).
function inTesta(data) {
  const l = percorsiDelGiorno(data).map((p, i) => ({ p, i, n: votanti(data, p.id).length })).filter((x) => x.n).sort((a, b) => b.n - a.n || a.i - b.i);
  return l.length ? Object.assign(l[0], { pari: l.length > 1 && l[1].n === l[0].n }) : null;
}
function giornoItinerari(arg) {
  const ok = (d) => CONT.giorni.some((g) => g.data === d);
  if (ok(arg)) return arg;
  const oggi = oggiIso(); if (ok(oggi)) return oggi;
  const ult = LS.get('rj.itiGiorno', ''); if (ok(ult)) return ult;
  return (CONT.giorni.find((g) => g.tappe.length) || CONT.giorni[0]).data;
}
const fmtGg = new Intl.DateTimeFormat('it-IT', { weekday: 'short', day: 'numeric' });
const fmtMese = new Intl.DateTimeFormat('it-IT', { month: 'short' });
/* ---------- Agenda del giorno (30/11–1/12) ----------
   Un programma condiviso per ogni giorno, che tutti modificano dal vivo. La giornata è divisa per città o luogo, nell'ordine
   del programma; dentro ogni città i blocchi (visite, pasti, pause) in fila, con gli spostamenti calcolati in mezzo; tra una
   città e l'altra il trasferimento in pulmino. Dormire solo nell'ultima città del giorno (blocco "notte", sempre in fondo).
   Database: agenda/{data} = { inizio: true, b: {id: blocco} }
     blocco = { t: partenza|visita|pausa|pasto|notte, n, tappa, c [lat, lon], rif {tappa, id}, dur, pos, lock, ora, nonPrima, col, tram, mod {u, n, ts} }
   Finché nessuno modifica, vale il modello calcolato dal programma (id fissi); alla prima modifica il modello va nel database.
   presenza/{data}/{uid} = {n, ts}: chi sta guardando il giorno. */
const aMin = (s) => { const m = /(\d{1,2}):(\d{2})/.exec(s || ''); return m ? +m[1] * 60 + +m[2] : null; };
const hhmm = (m) => String(Math.floor(m / 60) % 24).padStart(2, '0') + ':' + String(Math.round(m) % 60).padStart(2, '0');
const arrot = (m) => Math.round(m / 5) * 5;
const AG_PPM = 1.5, AG_TESTA = 34; // pixel per minuto, altezza dell'intestazione di una città
function giornoPrima(g) { const i = CONT.giorni.indexOf(g); for (let j = i - 1; j >= 0; j--) { const t = tappaDelGiorno(CONT.giorni[j]); if (t) return t; } return CONT.tappe[0] && CONT.tappe[0].notte !== false && g.tappe[0] !== CONT.tappe[0].id ? CONT.tappe[0] : null; }
// Il programma proposto usa solo i luoghi dell'app (non quelli aggiunti dal gruppo, che si aggiungono a mano).
function vedereBase(tid) { return vedereDi(tid).filter((p) => String(p.id).startsWith('b-')); }
function vedereDi(tid) { return tappa(tid) ? postiDi(tid, 'v') : []; }
function tramontoDi(g) { const t = tappaDelGiorno(g) || tappa(g.tappe[g.tappe.length - 1]); return t ? aMin(sole(g.data, t.lat, t.lon, false)) : null; }
function giornoTrasf(g) { const ts = g.tappe; const prima = giornoPrima(g); return ts.length > 1 || !!(prima && prima.id !== ts[ts.length - 1]); }
function bloccoVisita(p, extra) {
  const t = tappa(p.tappa) || {}, c = coordPosto(p) || [t.lat, t.lon];
  return Object.assign({ id: 'v-' + p.id, t: 'visita', n: p.n, tappa: p.tappa, rif: { tappa: p.tappa, id: p.id }, c, dur: p.dur || 60, col: t.colore || '' }, p.quando === 'tramonto' ? { tram: true } : p.quando === 'alba' ? { alba: true } : {}, extra || {});
}
// Programma del coordinatore (giorni[].programma, PDF del 3/12): soste e orari come li ha scritti lui.
// Ogni voce comincia non prima della sua ora (nonPrima); gli spostamenti li calcola l'app. Si cambia come il resto.
function modelloProgramma(g) {
  const ts = g.tappe.map(tappa).filter(Boolean), arrivo = ts[ts.length - 1], prima = giornoPrima(g) || ts[0], trasf = giornoTrasf(g);
  const b = {}; let pos = 0, n = 0;
  const add = (x) => { if (b[x.id]) x.id += '-' + (++n); x.pos = (pos += 10); b[x.id] = x; };
  g.programma.forEach((q) => {
    const o = aMin(q.o), t = tappa(q.ta);
    if (q.k === 'p') return add({ id: 'partenza', t: 'partenza', n: (trasf ? 'Partenza da ' : 'Si esce, a ') + prima.nome, tappa: prima.id, c: [prima.lat, prima.lon], dur: 0, lock: true, ora: o });
    if (q.k === 'v') {
      const p = postoDa(q.ta, 'b-' + q.ta + '-v-' + slug(q.t)); if (!p) return;
      const x = bloccoVisita(p, { dur: q.d, nonPrima: o }); delete x.tram; delete x.alba; if (q.nota) x.nota = q.nota; if (q.cn) x.cn = q.cn; if (q.mz) x.mz = q.mz; if (q.vi) x.via = { min: q.vi[0], km: q.vi[1], sosta: q.vi[2] || 0 }; return add(x);
    }
    const id = q.k === 'c' ? 'cena' : q.k === 'm' ? 'pranzo' : 'sosta-' + slug(q.n).slice(0, 20);
    // Posto indicato dal coordinatore: un locale dell'app (l) oppure l'albergo di quella notte (alb, dai posti del gruppo).
    const alb = q.alb && albergoNotte(q.alb === 'prima' ? dataPrima(g.data) : g.data);
    const rif = q.l ? { tappa: q.ta, id: 'b-' + q.ta + '-l-' + q.l } : alb ? { tappa: alb.tappa, id: alb.id } : null, pr = rif && postoDa(rif.tappa, rif.id);
    add(Object.assign({ id, t: q.k === 's' ? 'pausa' : 'pasto', n: pr ? q.n.replace(/ in hotel$/i, '') + ' da ' + pr.n : q.n, tappa: q.ta, c: (pr && coordPosto(pr)) || (t ? [t.lat, t.lon] : null), dur: q.d, nonPrima: o, col: t ? t.colore : '' }, pr ? { rif, nb: q.n } : {}, q.mz ? { mz: q.mz } : {}, q.nota ? { nota: q.nota } : {}, q.vi ? { via: { min: q.vi[0], km: q.vi[1], sosta: q.vi[2] || 0 } } : {}));
  });
  if (!b.partenza) add({ id: 'partenza', t: 'partenza', n: (trasf ? 'Partenza da ' : 'Si esce, a ') + prima.nome, tappa: prima.id, c: [prima.lat, prima.lon], dur: 0, lock: true, ora: 510 });
  if (dormeQui(g)) { const nt = bloccoNotte(arrivo, g.data); b.notte = nt; }
  albergoNelModello(g, b, arrivo, trasf);
  const d = { inizio: false, b, citta: {}, coord: true };
  // Nel PDF le durate comprendono gli spostamenti: se una voce farebbe partire in ritardo la successiva, si accorcia
  // (al massimo fino al 60% della durata indicata), così le ore del coordinatore restano dove le ha messe lui.
  for (let giro = 0; giro < 40; giro++) {
    const C = calcolaAgenda(g, d, true), voci = C.out.filter((o) => o.it && o.it.t !== 'partenza' && o.it.t !== 'notte');
    const tardi = voci.find((o, i) => i > 0 && o.it.nonPrima != null && o.t > o.it.nonPrima + 5);
    if (!tardi) break;
    const prima = voci[voci.indexOf(tardi) - 1].it, orig = (g.programma.find((q) => q.k === 'v' ? prima.rif && prima.rif.id === 'b-' + q.ta + '-v-' + slug(q.t) : q.n && prima.n.indexOf(q.n) === 0) || {}).d || prima.dur;
    const togli = Math.min(tardi.t - tardi.it.nonPrima, prima.dur - Math.ceil(orig * 0.6 / 5) * 5);
    if (togli < 5) { tardi.it.nonPrima = null; continue; } // non si può: quella voce comincia quando si arriva
    prima.dur -= Math.ceil(togli / 5) * 5;
  }
  Object.values(b).forEach((x) => { if (x.nonPrima === null) delete x.nonPrima; });
  return d;
}
// Modello di partenza calcolato dall'app (giorni senza programma del coordinatore).
function modelloGiorno(g) {
  const ts = g.tappe.map(tappa).filter(Boolean); if (!ts.length) return null;
  if (g.programma) return modelloProgramma(g);
  const arrivo = ts[ts.length - 1], prima = giornoPrima(g) || ts[0], trasf = giornoTrasf(g), tram = tramontoDi(g);
  const b = {}; let pos = 0;
  const add = (x) => { if (b[x.id]) return; x.pos = (pos += 10); b[x.id] = x; };
  add({ id: 'partenza', t: 'partenza', n: (trasf ? 'Partenza da ' : 'Si esce, a ') + prima.nome, tappa: prima.id, c: [prima.lat, prima.lon], dur: 0, lock: true, ora: 510 });
  if (trasf) {
    const tit = (g.titolo || '').toLowerCase();
    ts.forEach((t, i) => { if (i === 0 && t.notte !== false && i !== ts.length - 1) { vedereBase(t.id).filter((p) => tit.indexOf(p.n.toLowerCase()) >= 0).sort((a, b) => (b.quando === 'alba') - (a.quando === 'alba')).forEach((p) => add(bloccoVisita(p))); return; } if (i === ts.length - 1 || (i === 0 && t.notte !== false)) return; vedereBase(t.id).filter((p) => p.quando !== 'sera' && (p.quando !== 'tramonto' || t.notte === false)).forEach((p) => add(bloccoVisita(p))); });
    // All'arrivo il tramonto solo se il luogo è in città (non le dune a 40 km).
    // (non quello che il giorno dopo, restando in città, è già in programma)
    const dom = CONT.giorni[CONT.giorni.indexOf(g) + 1], poiT = dom && dom.tappe && dom.tappe.length && !giornoTrasf(dom) ? modelloGiorno(dom) : null;
    const tp = vedereBase(arrivo.id).find((p) => p.quando === 'tramonto' && coordPosto(p) && distanzaKm(coordPosto(p), [arrivo.lat, arrivo.lon]) < 8 && !(poiT && poiT.b[bloccoVisita(p).id]));
    if (tp) add(bloccoVisita(tp));
  } else {
    let tot = 0;
    const chiude = (p) => (p.orari && aMin(p.orari[1])) || 24 * 60;
    vedereBase(arrivo.id).filter((p) => !p.quando).map((p, i) => ({ p, i })).sort((a, c) => (chiude(a.p) <= 13 * 60) === (chiude(c.p) <= 13 * 60) ? a.i - c.i : chiude(a.p) <= 13 * 60 ? -1 : 1).map((x) => x.p).forEach((p) => { if (tot < 330) { add(bloccoVisita(p)); tot += (p.dur || 60) + 15; } });
    const tp = vedereBase(arrivo.id).find((p) => p.quando === 'tramonto');
    if (tp) add(bloccoVisita(tp));
  }
  add({ id: 'cena', t: 'pasto', n: 'Cena', tappa: arrivo.id, c: [arrivo.lat, arrivo.lon], dur: 75, lock: true, ora: 20 * 60 });
  if (dormeQui(g)) add(bloccoNotte(arrivo, g.data));
  albergoNelModello(g, b, arrivo, trasf);
  // Luoghi da tramonto fissati in modo da esserci quando cala il sole; il primo luogo da alba all'alba (si parte prima).
  const visite = Object.values(b).filter((x) => x.t === 'visita').sort((a, c) => a.pos - c.pos);
  // Se il tramonto è lontano dalla città (le dune), la cena è lì vicino, subito dopo, senza orario fisso.
  const tLont = visite.find((x) => x.tram && x.c && distanzaKm(x.c, [arrivo.lat, arrivo.lon]) > 15);
  if (tLont && b.cena) Object.assign(b.cena, { n: 'Cena vicino a ' + tLont.n, c: tLont.c, lock: false, ora: null, nota: 'Da chiedere al coordinatore' });
  visite.forEach((x, i) => {
    const tx = tappa(x.tappa);
    if (x.tram && tram) { Object.assign(x, { lock: true, ora: arrot(tram - Math.min(Math.round(x.dur * 0.65), 120)), perche: 'tramonto' }); // il tramonto cade a due terzi della visita
      const po = x.rif && postoSosta(x.rif), ch = po && po.orari && aMin(po.orari[1]); if (ch && x.ora + x.dur > ch) x.ora = arrot(ch - x.dur); } // …ma se chiude prima, si finisce alla chiusura
    if (x.alba && i === 0) { const al = aMin(sole(g.data, tx.lat, tx.lon, true)); if (al) { Object.assign(x, { lock: true, ora: arrot(al - 20), perche: 'alba' }); b.partenza.ora = Math.floor((al - 30) / 15) * 15; } }
  });
  // Le visite proposte non cominciano prima dell'apertura.
  Object.values(b).forEach((x) => { const p = x.t === 'visita' && !x.lock && x.rif && postoSosta(x.rif); if (p && p.orari && aMin(p.orari[0])) x.nonPrima = aMin(p.orari[0]); });
  const d = { inizio: false, b, citta: {} };
  // Nei trasferimenti, se si arriva presto, i luoghi della città d'arrivo che ci stanno: i monumenti finiscono entro il tramonto,
  // le passeggiate all'aperto (aperto: vicoli, mercati, laghi) fino a 45 minuti dopo. Niente avvisi nuovi; un monumento che chiuderebbe
  // durante la visita si accorcia fino alla chiusura, se resta almeno il 70% del tempo stimato. Calcolo con i tempi stimati.
  if (trasf) {
    const limite = tram || 18 * 60;
    const fuori = (C) => C.out.some((o) => o.it && o.it.t === 'visita' && !o.it.lock && o.t + o.dur > limite + (aperto(o.it) ? 45 : 0));
    const aperto = (x) => { const p = x.rif && postoSosta(x.rif); return !!(p && p.aperto); };
    let C0 = calcolaAgenda(g, d, true);
    const prova = (x) => {
      const po = postoSosta(x.rif); if (po && po.orari && aMin(po.orari[0])) x.nonPrima = aMin(po.orari[0]);
      b[x.id] = x; let C = calcolaAgenda(g, d, true);
      const p = postoSosta(x.rif), o = C.out.find((q) => q.k === x.id), chiude = p && p.orari && aMin(p.orari[1]);
      if (o && chiude && o.t + x.dur > chiude && chiude - o.t >= x.dur * 0.7) { x.dur = Math.floor((chiude - o.t) / 15) * 15; C = calcolaAgenda(g, d, true); }
      if (C.avv.length > C0.avv.length || fuori(C)) { delete b[x.id]; return; }
      C0 = C;
    };
    const tramQui = visite.find((x) => x.tram && x.tappa === arrivo.id);
    // Se il giorno dopo si resta in città, i suoi luoghi restano a quel giorno.
    const domani = CONT.giorni[CONT.giorni.indexOf(g) + 1], poi = domani && domani.tappe && domani.tappe.length && !giornoTrasf(domani) ? modelloGiorno(domani) : null;
    vedereBase(arrivo.id).filter((p) => !p.quando && !b[bloccoVisita(p).id] && !(poi && poi.b[bloccoVisita(p).id])).forEach((p, k) => {
      const x = bloccoVisita(p); x.pos = (tramQui ? tramQui.pos : b.cena ? b.cena.pos : 1e5) - 5 + k / 100; prova(x);
    });
    // Poi, la mattina prima di partire, i luoghi della città dove si è dormito che il giorno prima non c'erano (se non fanno arrivare tardi).
    const ieri = CONT.giorni[CONT.giorni.indexOf(g) - 1], gia = ieri && ieri.tappe && ieri.tappe.length ? modelloGiorno(ieri) : null;
    if (g.tappe[0] === prima.id && prima.id !== arrivo.id) {
      vedereBase(prima.id).filter((p) => !p.quando && !b[bloccoVisita(p).id] && !(gia && gia.b[bloccoVisita(p).id])).forEach((p, k) => {
        const x = bloccoVisita(p); x.pos = b.partenza.pos + (k + 1) / 100; prova(x);
      });
    }
    Object.values(b).sort((a2, c) => a2.pos - c.pos).forEach((x, i) => { if (x.t !== 'notte') x.pos = (i + 1) * 10; });
  }
  return d;
}
// Si dorme nell'ultima città del giorno, salvo l'ultima sera (il giorno dopo c'è solo il volo).
function dormeQui(g) { const i = CONT.giorni.indexOf(g), dopo = CONT.giorni[i + 1]; return !!(dopo && dopo.tappe.length); }
// Albergo prenotato dal coordinatore per una notte (posti del gruppo con il campo notti, caricati dall'organizzatore).
function albergoNotte(data) {
  const h = data && Object.entries((gruppo() || {}).posti || {}).find(([, p]) => p && p.tipo === 'd' && (p.notti || []).indexOf(data) >= 0);
  return h ? { id: h[0], tappa: h[1].tappa, n: h[1].n } : null;
}
function progMio(g) { const pr = progDi(g); return !!(pr && pr.autore && pr.autore.id === io().id); }
function dataPrima(data) { const i = CONT.giorni.findIndex((x) => x.data === data); return i > 0 ? CONT.giorni[i - 1].data : null; }
function bloccoNotte(t, data) {
  const x = { id: 'notte', t: 'notte', n: 'Notte a ' + t.nome, tappa: t.id, c: null, dur: 0, pos: 1e6 };
  const h = albergoNotte(data);
  if (h) Object.assign(x, { n: 'Notte da ' + h.n, rif: { tappa: h.tappa, id: h.id } });
  return x;
}
// La partenza del mattino è dall'albergo della notte prima; l'ultimo giorno, se c'è un albergo (Delhi Aerocity), compare prima dell'aeroporto.
function albergoNelModello(g, b, arrivo, trasf) {
  const h = albergoNotte(dataPrima(g.data));
  if (b.partenza && h) Object.assign(b.partenza, { n: (trasf ? 'Partenza da ' : 'Si esce da ') + h.n, rif: { tappa: h.tappa, id: h.id } });
  if (!b.notte && !dormeQui(g) && albergoNotte(g.data)) { const nt = bloccoNotte(arrivo, g.data); nt.n = nt.n.replace(/^Notte da /, '') + ', poi l\'aeroporto'; b.notte = nt; }
}
function tappaDiBlocco(g, x) {
  if (x.tappa && g.tappe.indexOf(x.tappa) >= 0) return x.tappa;
  if (x.rif && g.tappe.indexOf(x.rif.tappa) >= 0) return x.rif.tappa;
  if (x.t === 'partenza') return '';
  if (x.c) return g.tappe.map(tappa).filter(Boolean).sort((a, b) => distanzaKm(x.c, [a.lat, a.lon]) - distanzaKm(x.c, [b.lat, b.lon]))[0].id;
  return g.tappe[g.tappe.length - 1];
}
/* Programmi del giorno (3/12): il programma del coordinatore non si tocca. Chi modifica lavora su un suo programma:
   privato (privati/{uid}/programmi/{data}/{id}, lo vede solo lui) finché non lo rende pubblico (g2/{codice}/programmi/{data}/{id}).
   Programma = {nome, autore {id, n}, ts, base, b, citta}. "Ci sto": g2/{codice}/cisto/{data}/{uid} = 'coord' o id (uno a giorno). */
let PRIV = LS.get('rj.priv', {}), codaPriv = LS.get('rj.privCoda', {}), PRIVV = null, privInCorso = false, timerPriv = null, VISTE = LS.get('rj.viste', {});
function priv() { if (!PRIVV) { PRIVV = JSON.parse(JSON.stringify(PRIV || {})); Object.keys(codaPriv).forEach((k) => impostaIn(PRIVV, k, codaPriv[k])); } return PRIVV; }
function privScrivi(campi) { Object.assign(codaPriv, campi); LS.set('rj.privCoda', codaPriv); PRIVV = null; clearTimeout(timerPriv); timerPriv = setTimeout(privSincronizza, 300); }
async function privSincronizza() {
  if (!FIREBASE_DB || !ACC || privInCorso || !navigator.onLine) return;
  privInCorso = true;
  try {
    const tok = await tokenAcc(), u = FB() + '/privati/' + encodeURIComponent(ACC.uid);
    const invio = Object.assign({}, codaPriv);
    if (Object.keys(invio).length) {
      const r = await fetch(u + '.json?auth=' + encodeURIComponent(tok), { method: 'PATCH', body: JSON.stringify(compatta(invio)) });
      if (!r.ok) throw new Error('I tuoi programmi non si possono salvare adesso (' + r.status + ').');
      Object.keys(invio).forEach((k) => { if (JSON.stringify(codaPriv[k]) === JSON.stringify(invio[k])) delete codaPriv[k]; }); LS.set('rj.privCoda', codaPriv);
    }
    const r2 = await fetch(u + '/programmi.json?auth=' + encodeURIComponent(tok));
    if (r2.ok) { PRIV = { programmi: (await r2.json()) || {} }; LS.set('rj.priv', PRIV); PRIVV = null; }
  } catch (e) { /* resta in coda, si riprova */ }
  privInCorso = false;
  if (rotta.nome === 'itinerari' && !AG.drag && !AG.press) disegnaSePossibile();
}
function progMiei(data) { return Object.entries(((priv().programmi || {})[data]) || {}).filter(([, x]) => x && x.b).map(([id, x]) => Object.assign({}, x, { id, k: 'm:' + id })); }
function progPubblici(data) { return Object.entries(((gruppo().programmi || {})[data]) || {}).filter(([, x]) => x && x.b && x.autore && PROPRIETARI.indexOf(x.autore.id) >= 0).map(([id, x]) => Object.assign({}, x, { id, k: 'p:' + id })).sort((a, b) => (a.ts || 0) - (b.ts || 0)); }
function vistaDi(g) {
  const v = VISTE[g.data] || 'coord';
  if (v.startsWith('m:') && !progMiei(g.data).some((x) => x.k === v)) return 'coord';
  if (v.startsWith('p:') && !progPubblici(g.data).some((x) => x.k === v)) return 'coord';
  return v;
}
function vediProg(data, v) { if (VISTE[data] !== v) AG.edit = false; VISTE[data] = v; LS.set('rj.viste', VISTE); AG.locale = null; AG.sel = null; AG.storia = AG.storia.filter((x) => x.data !== data); }
function progDi(g, v) { v = v || vistaDi(g); return v === 'coord' ? null : (v.startsWith('m:') ? progMiei(g.data) : progPubblici(g.data)).find((x) => x.k === v) || null; }
// Nei testi della pagina d'invito: "Ci sto" solo se si sa già che è acceso (prima della sincronizzazione del gruppo non si sa).
function ciStoNoto() { return false; } // 10/12: "Ci sto" tolto del tutto
function ciStoAttivo() { return false; } // 10/12: "Ci sto" tolto del tutto (i dati restano nel database)
function ciSto(data) { return (gruppo().cisto || {})[data] || {}; }
function chiCiSta(data, v) { return Object.entries(ciSto(data)).filter(([, x]) => x === v).map(([u]) => u); }
function agDati(g) {
  const pr = progDi(g);
  if (!pr) return modelloGiorno(g);
  const db = pr;
  // Le corsie dell'1/12 non ci sono più: i blocchi tornano in fila; i blocchi vecchi senza tappa la prendono dal luogo.
  const b = {}, daPulire = [];
  Object.values(db.b || {}).forEach((x) => { if (!x || !x.id) return; if (x.t === 'bivio') { daPulire.push(x.id); return; } b[x.id] = Object.assign({}, x, { tappa: x.t === 'partenza' ? (x.tappa || '') : tappaDiBlocco(g, x) }); });
  if (!b.notte && dormeQui(g)) { const ul = tappa(g.tappe[g.tappe.length - 1]); if (ul) { b.notte = bloccoNotte(ul, g.data); b.notte.virtuale = true; } }
  return { inizio: true, b, citta: db.citta || {}, prog: pr };
}
// Gruppi della giornata: la partenza, poi le città nell'ordine del programma con i loro blocchi.
function gruppiDi(g, d) {
  const tutti = Object.values(d.b).filter(Boolean).sort((a, b) => a.pos - b.pos);
  return { partenza: tutti.find((x) => x.t === 'partenza'), citta: g.tappe.map((tid) => ({ tid, t: tappa(tid), items: tutti.filter((x) => x.t !== 'partenza' && x.tappa === tid).sort((a, b) => (a.t === 'notte') - (b.t === 'notte') || a.pos - b.pos) })).filter((x) => x.t) };
}
// Calcolo degli orari: spostamenti (Google Maps se c'è, altrimenti stima), attese davanti agli orari fissi e al tramonto, avvisi.
function calcolaAgenda(g, d, senzaGoogle) {
  const out = [], avv = [], gruppi = [], tram = tramontoDi(g), arrivo = tappa(g.tappe[g.tappe.length - 1]);
  let t = 510, pos = null, guida = 0, strada = 0, finePulmino = null;
  // Nel programma: i tempi del coordinatore dove ci sono, altrimenti la stima dell'app. Google Maps solo nel popup del tratto.
  const spost = (a, b) => tratto(a, b);
  const G = gruppiDi(g, d);
  const viaggio = (c, it) => { if (!pos || !c) return; if (distanzaKm(pos, c) < 0.15) { pos = c; return; } const tr = it && it.via ? { tipo: 'pulmino', min: it.via.min, km: it.via.km, co: true, sosta: it.via.sosta || 0 } : spost(pos, c, t); if (tr && it && it.mz === 'tuk' && tr.tipo !== 'piedi') tr.tuk = true; if (tr) { out.push({ k: 'sp-' + out.length, sp: tr, t, dur: tr.min, da: pos, a: c }); t += tr.min; if (tr.tipo === 'pulmino') { guida += tr.min; strada += tr.km; if (tr.min >= 30) finePulmino = t; } } pos = c; };
  const metti = (it) => {
    if (it.t === 'notte') { if (t < 24 * 60) out.push({ k: 'gap-notte', gap: true, t, dur: 24 * 60 - t, tappa: it.tappa, prima: 'notte' }); t = Math.max(t, 24 * 60); out.push({ k: it.id, it, t, dur: 0 }); return; }
    if (it.c) viaggio(it.c, it);
    const fisso = it.lock ? it.ora : it.nonPrima;
    if (fisso != null && t < fisso) { out.push({ k: 'gap-' + it.id, gap: true, t, dur: fisso - t, tappa: it.tappa, prima: it.id }); t = fisso; } // spazio vuoto: toccandolo si aggiunge qualcosa lì
    if (it.lock && t > it.ora + 5) avv.push({ id: it.id, txt: it.n + ' è fissato alle ' + hhmm(it.ora) + ': si arriva alle ' + hhmm(arrot(t)) + '.' });
    const p = it.rif && postoSosta(it.rif);
    if (p && p.chiuso && p.chiuso.indexOf(new Date(g.data + 'T12:00:00').getDay()) >= 0) avv.push({ id: it.id, txt: it.n + ' il ' + new Date(g.data + 'T12:00:00').toLocaleDateString('it-IT', { weekday: 'long' }) + ' è chiuso.' });
    if (p && p.orari) { const a = aMin(p.orari[0]), c = aMin(p.orari[1]); const disc = (p.discordi ? ' Le fonti non concordano: vedi la scheda.' : '') + (it.cn ? ' Il coordinatore: ' + it.cn : ''); if (a && t < a - 5) avv.push({ id: it.id, txt: it.n + ' apre alle ' + p.orari[0].replace(/^0/, '') + ': nel programma ci sei alle ' + hhmm(arrot(t)).replace(/^0/, '') + '.' + disc }); if (c && t + it.dur > c + 5) avv.push({ id: it.id, txt: it.n + ' chiude alle ' + p.orari[1].replace(/^0/, '') + ': nel programma la visita va dalle ' + hhmm(arrot(t)).replace(/^0/, '') + ' alle ' + hhmm(arrot(t + it.dur)).replace(/^0/, '') + '.' + disc }); }
    if (p && p.pausa) { const a = aMin(p.pausa[0]), c = aMin(p.pausa[1]); if (t < c - 5 && t + it.dur > a + 5) avv.push({ id: it.id, txt: it.n + ' è chiuso dalle ' + p.pausa[0].replace(/^0/, '') + ' alle ' + p.pausa[1].replace(/^0/, '') + ': nel programma ci sei dalle ' + hhmm(arrot(t)).replace(/^0/, '') + ' alle ' + hhmm(arrot(t + it.dur)).replace(/^0/, '') + '.' + (p.discordi ? ' Le fonti non concordano: vedi la scheda.' : '') }); }
    const alba = it.alba ? aMin(sole(g.data, (tappa(it.tappa) || arrivo).lat, (tappa(it.tappa) || arrivo).lon, true)) : null;
    if (alba && t > alba + 90) avv.push({ id: it.id, txt: it.n + ' rende all\'alba (' + hhmm(alba) + '): ci sei alle ' + hhmm(arrot(t)) + '.' });
    if (it.tram && tram && (t > tram + 10 || t + it.dur < tram - 40)) avv.push({ id: it.id, txt: it.n + ' rende al tramonto (' + hhmm(tram) + '): ci sei ' + hhmm(arrot(t)) + '–' + hhmm(arrot(t + it.dur)) + '.' });
    out.push({ k: it.id, it, t, dur: it.dur });
    t += it.dur;
  };
  if (G.partenza) { t = G.partenza.ora; pos = G.partenza.c; out.push({ k: G.partenza.id, it: G.partenza, t, dur: 0 }); }
  G.citta.forEach((gr) => {
    // Il trasferimento verso la città finisce dove comincia la prima cosa da fare (o in centro, se non c'è niente).
    const primo = gr.items.find((x) => x.c && x.t !== 'notte');
    const vuota = !gr.items.some((x) => x.t !== 'notte'), qui = G.partenza && G.partenza.tappa === gr.tid;
    // Se si parte dalla stessa città, lo spostamento verso il primo posto sta dentro la città.
    if (!qui) { if (primo) viaggio(primo.c, primo); else if (!vuota || gr.tid === arrivo.id) viaggio([gr.t.lat, gr.t.lon]); }
    if (vuota && G.partenza && G.partenza.tappa === gr.tid && gr.tid !== arrivo.id) return;
    const g0 = { tid: gr.tid, t0: t, vuota }, libero = ((d.citta || {})[gr.tid] || {}).libero || 0;
    out.push({ k: 'gr-' + gr.tid, gruppo: g0, t });
    // Il tempo libero allarga la città: va dopo l'ultima cosa da fare, prima della notte.
    let fatto = !libero;
    const lib = () => { if (fatto) return; fatto = true; out.push({ k: 'gapl-' + gr.tid, gap: true, t, dur: libero, tappa: gr.tid, prima: 'notte' }); t += libero; };
    gr.items.forEach((x) => { if (x.t === 'notte') { lib(); g0.fine = t; } metti(x); }); lib(); if (g0.fine == null) g0.fine = t;
    g0.libero = libero;
    g0.t1 = t; gruppi.push(g0);
  });
  const trasf = giornoTrasf(g);
  if (trasf && finePulmino && tram && finePulmino > tram + 30) avv.push({ txt: 'Ultimo tratto in pulmino col buio: si arriva verso le ' + hhmm(arrot(finePulmino)) + '.' + (g.buio ? ' Il coordinatore: ' + g.buio : '') });
  if (guida > 7 * 60) avv.push({ txt: 'Circa ' + fmtMin(arrot(guida)) + ' di pulmino: giornata pesante.' });
  return { out, avv, gruppi, guida, strada, fine: t, tram, arrivo, finePulmino, trasf, G };
}
function riassuntoGiornata(g) {
  const d = agDati(g); if (!d) return '';
  const c = calcolaAgenda(g, d), p = d.b.partenza, ga = c.gruppi.find((x) => x.tid === c.arrivo.id);
  return (c.trasf ? 'Partenza ' : 'Si esce alle ') + (p ? hhmm(p.ora) : '8:30') + (c.trasf && ga ? ', arrivo a ' + c.arrivo.nome + ' verso le ' + hhmm(arrot(ga.t0)) : '') + (c.guida > 30 ? ', circa ' + fmtMin(arrot(c.guida)) + ' di pulmino' : '');
}
function giornoModificato(g) { return progMiei(g.data).length > 0 || progPubblici(g.data).length > 0; }

/* ---------- Scritture: ogni modifica tocca solo i campi cambiati, con l'inversa per "Annulla" ---------- */
let AG = { data: '', locale: null, drag: null, sel: null, storia: [], press: null };
function agLeggi(d, k) { const p = k.split('/'); let x = d; for (const s of p) { if (x == null) return null; x = x[s]; } return x == null ? null : JSON.parse(JSON.stringify(x)); }
function agScrivi(g, patch, annulla) {
  if (!membro()) { AG.locale = null; disegnaAgenda(); setTimeout(() => chiediAccount('modificare il programma'), 40); return; }
  const d = agDati(g), me = io(), v = vistaDi(g), pr = d.prog, mio = pr && pr.autore && pr.autore.id === me.id;
  const pubblico = v.startsWith('p:'), pre = 'programmi/' + g.data + '/' + (pr ? pr.id : '') + '/', inv = {}, mod = { u: me.id, n: me.n || '', ts: Date.now() }, campi = {};
  const scrivi = (c) => (pubblico ? grScrivi(c, true) : privScrivi(c));
  Object.keys(patch).forEach((k) => { inv[k] = agLeggi(d, k); });
  const pulito = (x) => { const y = Object.assign({}, x); delete y.virtuale; delete y.prog; return y; };
  if (!pr || !mio) {
    // Il programma del coordinatore (o quello di un altro) non si tocca: si crea un programma proprio, privato, con la modifica.
    const id = nuovoId(), tutto = { b: {}, citta: JSON.parse(JSON.stringify(d.citta || {})) }; Object.values(d.b).forEach((x) => { tutto.b[x.id] = pulito(x); });
    Object.keys(patch).forEach((k) => impostaIn(tutto, k, patch[k]));
    const nome = nomeNuovoProg(g, pr);
    privScrivi({ ['programmi/' + g.data + '/' + id]: Object.assign({ nome, autore: { id: me.id, n: me.n || '' }, ts: Date.now(), base: v }, tutto) });
    const aperto = AG.sel; vediProg(g.data, 'm:' + id); AG.edit = true; agChiudi(true); disegna(); if (aperto) setTimeout(() => agApri(aperto), 60); // il foglio si riapre sul blocco, ora del nuovo programma
    toast('Creato «' + nome + '»: lo vedi solo tu finché non lo rendi pubblico.');
    return;
  } else {
    const interi = {};
    Object.keys(patch).forEach((k) => {
      const v = patch[k], m = /^b\/([^/]+)(\/(.*))?$/.exec(k);
      // Un blocco che nel database non c'è ancora (la notte aggiunta dall'app) si scrive intero.
      if (m && m[2] && d.b[m[1]] && d.b[m[1]].virtuale) { interi[m[1]] = interi[m[1]] || pulito(d.b[m[1]]); impostaIn(interi[m[1]], m[3], v); return; }
      if (m && !m[2] && v && typeof v === 'object' && !annulla) campi[pre + k] = Object.assign({}, v, { mod });
      else campi[pre + k] = v;
      if (m && m[2] && !annulla && d.b[m[1]]) campi[pre + 'b/' + m[1] + '/mod'] = mod;
    });
    Object.keys(interi).forEach((id) => { campi[pre + 'b/' + id] = Object.assign(interi[id], annulla ? {} : { mod }); });
    if (false) { d.daPulire.forEach((id) => { campi[pre + 'b/' + id] = null; }); campi[pre + 'cor'] = null; campi[pre + 'ci'] = null; Object.values(d.b).forEach((x) => { if (!x.virtuale && !patch['b/' + x.id]) campi[pre + 'b/' + x.id + '/tappa'] = x.tappa; }); }
  }
  campi[pre + 'ts'] = Date.now();
  if (!annulla) { AG.storia.push({ data: g.data, inv }); if (AG.storia.length > 30) AG.storia.shift(); }
  scrivi(campi);
}
function nomeNuovoProg(g, pr) {
  const me = io(), base = pr ? 'Copia di «' + pr.nome + '»' : 'Programma di ' + (me.n || 'me');
  const nomi = progMiei(g.data).concat(progPubblici(g.data)).map((x) => x.nome); let n = base, i = 2; while (nomi.indexOf(n) >= 0) n = base + ' ' + (i++);
  return n;
}
function agAnnulla() {
  const x = AG.storia.pop(); if (!x) return; const g = CONT.giorni.find((y) => y.data === x.data); if (!g) return;
  agScrivi(g, Object.assign({}, x.inv), true); disegnaAgenda();
}
function posTra(a, b) { return a == null && b == null ? 10 : a == null ? b - 10 : b == null ? a + 10 : (a + b) / 2; }

/* ---------- Dal vivo: flusso di Firebase sul giorno aperto e presenza ---------- */
let AG_ES = [], AG_ES_D = '', AG_PRES = null;
function agSmetti() { AG_ES.forEach((e) => e.close()); AG_ES = []; if (AG_ES_D && membro()) grScrivi({ ['presenza/' + AG_ES_D + '/' + io().id]: null }); AG_ES_D = ''; clearInterval(AG_PRES); AG_PRES = null; }
async function agAscolta(data) {
  if (AG_ES_D === data || !FIREBASE_DB || !codiceGruppo() || !(ACC || OSP) || !window.EventSource || !navigator.onLine) return;
  agSmetti(); AG_ES_D = data;
  let tok; try { tok = await tokenLettura(); } catch (e) { return; }
  if (AG_ES_D !== data) return;
  const base = FIREBASE_DB.replace(/\/$/, '') + '/g2/' + encodeURIComponent(codiceGruppo());
  const apri = (ramo) => {
    const es = new EventSource(base + '/' + ramo + '/' + data + '.json?auth=' + encodeURIComponent(tok));
    const applica = (e, patch) => {
      let m; try { m = JSON.parse(e.data); } catch (er) { return; }
      if (!m) return;
      GR[ramo] = GR[ramo] || {};
      if (m.path === '/' && !patch) GR[ramo][data] = m.data || {};
      else { GR[ramo][data] = GR[ramo][data] || {}; const radice = m.path.replace(/^\//, ''); if (patch) Object.keys(m.data || {}).forEach((k) => impostaIn(GR[ramo][data], (radice ? radice + '/' : '') + k, m.data[k])); else impostaIn(GR[ramo][data], radice, m.data); }
      GRV = null; clearTimeout(agTimerLS); agTimerLS = setTimeout(() => LS.set('rj.gr', GR), 1500);
      if (rotta.nome === 'itinerari' && !AG.drag && !AG.press) disegnaAgenda();
    };
    es.addEventListener('put', (e) => applica(e, false));
    es.addEventListener('patch', (e) => applica(e, true));
    es.addEventListener('auth_revoked', () => { const d = AG_ES_D; agSmetti(); agAscolta(d); });
    es.onerror = () => {};
    AG_ES.push(es);
  };
  apri('programmi');
  return; // 10/12: niente più "Ci sto" né presenza
  const ci = () => { const me = io(); grScrivi({ ['presenza/' + data + '/' + me.id]: { n: me.n || '', ts: Date.now() } }); };
  ci(); AG_PRES = setInterval(ci, 60000);
}
let agTimerLS = null;
function presentiDi(data) { const p = (gruppo().presenza || {})[data] || {}; return Object.entries(p).filter(([, x]) => x && Date.now() - x.ts < 150000).map(([u, x]) => ({ u, n: x.n || nomeDi(u) })); }
const COLORI_PERS = ['#a8322b', '#23795a', '#7b4bb0', '#b8860b', '#1f6fb2', '#c2410c', '#0f766e', '#9d174d'];
function colorePers(u) { let h = 0; for (const ch of String(u)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return COLORI_PERS[h % COLORI_PERS.length]; }

/* ---------- Pagina del giorno ---------- */
function vistaItinerari(arg) {
  const data = giornoItinerari(String(arg || '').split('/')[0]), gi = CONT.giorni.findIndex((x) => x.data === data), g = CONT.giorni[gi];
  LS.set('rj.itiGiorno', data);
  if (AG.data !== data) { AG.data = data; AG.locale = null; AG.sel = null; }
  let h = '<nav class="striscia" aria-label="Giorni del viaggio">' + CONT.giorni.map((x) => {
    const t = tappaDelGiorno(x), m = x.tappe.length && giornoModificato(x);
    return '<a href="#itinerari/' + esc(x.data) + '" class="' + (x.data === data ? 'qui' : '') + (x.tappe.length ? '' : ' viaggio') + '"' + (t ? stileCitta(t) : '') + (x.data === data ? ' aria-current="date"' : '') + '>' +
      '<span class="gg">' + esc(fmtGg.format(dataDa(x.data))) + '</span><span class="mm">' + esc(fmtMese.format(dataDa(x.data))) + '</span>' +
      '<span class="segno">' + (m ? '•' : '') + '</span><span class="vh">' + (m ? 'modificato dal gruppo' : '') + '</span></a>';
  }).join('') + '</nav>';
  const prima = CONT.giorni[gi - 1], dopo = CONT.giorni[gi + 1];
  h += '<div class="giorno-nav">' + (prima ? '<a href="#itinerari/' + esc(prima.data) + '" aria-label="Giorno prima">' + ICO.sx + '</a>' : '<span></span>') +
    '<div><span class="quando">Giorno ' + (gi + 1) + ', ' + esc(fmtLungo.format(dataDa(data))) + '</span><h2>' + esc(g.titolo) + '</h2></div>' +
    (dopo ? '<a href="#itinerari/' + esc(dopo.data) + '" aria-label="Giorno dopo">' + ICO.dx + '</a>' : '<span></span>') + '</div>';
  if (!g.tappe.length) { agSmetti(); return { titolo: 'Programmi', html: h + (g.voli ? htmlVoli(g.voli) : '') + '<div class="pannello vuoto"><h3>Giorno di viaggio</h3><p class="tenue">' + (g.nota ? esc(g.nota) + '. ' : '') + 'Niente da organizzare in questo giorno.</p></div>', dopo: centraStriscia }; }
  h += htmlSchedeProg(g);
  if (g.nc && g.nc.length) h += '<div class="nota-coord"><p><b>Note del coordinatore</b></p><ul>' + g.nc.map((x) => '<li>' + esc(x) + '</li>').join('') + '</ul></div>';
  if (g.nota) h += '<p class="tenue intro-giorno">' + esc(g.nota) + '.</p>';
  h += htmlScelteGiorno(g.data);
  h += htmlAvvisoGruppo(); // niente più casella del nome: il nome si sceglie con il PIN solo quando serve
  h += '<div class="ag-riep" id="agRiep"></div><ul class="ag-avvisi" id="agAvvisi"></ul>' +
    '<div class="ag-barra">' + (AG.edit ? '<button class="chip" data-az="agAnnulla" id="agAnn">Annulla</button>' : '') + '' + '<span class="ag-chi" id="agChi" aria-label="Chi sta guardando"></span></div>' +
    '<div class="agenda" id="agenda"></div>';
  h += '<p class="riga-mappa percorso-mappa" id="agMappa"></p><p class="pie">Tratti in pulmino coi tempi del coordinatore; dove lui non li dà, una stima dell\'app. Tocca un tratto per la mappa e i tempi di Google Maps per quel giorno e quell\'ora.</p>';
  return { titolo: 'Programmi', html: h, dopo() { centraStriscia(); disegnaAgenda(); agAscolta(data); } };
}
// Schede dei programmi del giorno: coordinatore, i miei (privati o pubblici), quelli pubblici degli altri. Sotto, i comandi.
function htmlSchedeProg(g) {
  const me = io().id, v = vistaDi(g), miei = progMiei(g.data), pub = progPubblici(g.data), mieiPub = pub.filter((x) => x.autore && x.autore.id === me), altri = pub.filter((x) => !(x.autore && x.autore.id === me));
  const n = (k) => chiCiSta(g.data, k).length;
  const scheda = (k, nome, sotto) => '<button class="prog-tab' + (k === v ? ' qui' : '') + '" data-az="agVista" data-v="' + esc(k) + '"' + (k === v ? ' aria-current="true"' : '') + '><b>' + esc(nome) + '</b><small>' + sotto + '</small></button>';
  const ci = (k) => ciStoAttivo() && n(k) ? ' · ' + n(k) + ' ci sta' + (n(k) > 1 ? 'nno' : '') : '';
  let h = '<nav class="prog-tabs" aria-label="Programmi del giorno">' + scheda('coord', g.programma ? 'Coordinatore' : 'Proposto dall\'app', (g.programma ? 'originale' : 'calcolato') + ci('coord'));
  miei.forEach((x) => { h += scheda(x.k, x.nome, 'tuo, solo tu'); });
  mieiPub.forEach((x) => { h += scheda(x.k, x.nome, 'tuo, pubblico' + ci(x.k)); });
  altri.forEach((x) => { h += scheda(x.k, x.nome, 'di ' + esc((x.autore && x.autore.n) || 'qualcuno') + ci(x.k)); });
  h += '</nav>';
  if (!miei.length && !pub.length) h = ''; // solo il programma del coordinatore: niente schede
  const pr = progDi(g), mio = pr && pr.autore && pr.autore.id === me, privato = v.startsWith('m:');
  h += '<div class="prog-comandi">';
  const btnInfo = '<button class="chip info-prog" data-az="agInfo" aria-label="Come si usano e si modificano i programmi">' + ICO.info + '</button>';
  if (!superadmin()) return h + btnInfo + '</div>'; // gli ospiti guardano soltanto
  const btnMod = mio ? '<button class="chip' + (AG.edit ? ' on' : '') + '" data-az="agModifica" aria-pressed="' + !!AG.edit + '">' + (AG.edit ? 'Fine modifiche' : 'Modifica') + '</button>' : '<button class="chip" data-az="agModifica">Modifica una copia del programma</button>';
  if (privato) h += '<p class="tenue">Lo vedi solo tu.</p>' + btnMod + '<button class="chip" data-az="agRinomina">Rinomina</button><button class="chip" data-az="agPubblica">Rendi pubblico</button><button class="chip" data-az="agElimina">Elimina</button>';
  else {
    h += btnMod;
    if (mio) h += '<button class="chip" data-az="agRinomina">Rinomina</button><button class="chip" data-az="agPrivato">Rendi privato</button><button class="chip" data-az="agElimina">Elimina</button>';
  }
  return h + btnInfo + '</div>';
}
// Azzera i programmi: nel gruppo (solo l'organizzatore) e sul telefono.
function azzeraAgenda(data) {
  const k = data ? 'agenda/' + data : 'agenda';
  Object.keys(coda).forEach((c) => { if (c === k || c.startsWith(k + '/')) delete coda[c]; });
  if (data) { if (GR.agenda) delete GR.agenda[data]; } else delete GR.agenda;
  LS.set('rj.gr', GR); AG.storia = AG.storia.filter((x) => data && x.data !== data); AG.locale = null;
  if (codiceGruppo() && ACC) coda[k] = null;
  LS.set('rj.grCoda', coda); GRV = null; clearTimeout(timerGr); timerGr = setTimeout(grSincronizza, 150);
}
function agGiorno() { return CONT.giorni.find((x) => x.data === AG.data); }
// Disegno dell'agenda: i nodi restano gli stessi (chiave = id), così i blocchi si muovono con una transizione.
// Programmi: scorrendo col dito a sinistra o a destra si passa al giorno dopo o prima.
// Non vale sulle strisce che scorrono da sole (giorni, schede, voli), nel foglio in basso e mentre si trascina un blocco.
// Campi del PIN: solo cifre, al massimo 4 (anche incollando).
document.addEventListener('input', (e) => { const i = e.target; if (i.classList && i.classList.contains('pin')) { const v = i.value.replace(/\D/g, '').slice(0, 4); if (v !== i.value) i.value = v; } });
let SWIPE = null;
document.addEventListener('touchstart', (e) => {
  SWIPE = null;
  if (rotta.nome === 'tappa' && e.touches.length === 1 && e.target.closest && !e.target.closest('.mappa-luoghi, #agFoglio, #agVelo, input, textarea, .pop-foto, .nastro')) { const t = e.touches[0]; SWIPE = { x: t.clientX, y: t.clientY, ts: Date.now(), tappa: true }; return; }
  if (rotta.nome !== 'itinerari' || e.touches.length !== 1 || !e.target.closest) return;
  if (e.target.closest('.striscia, .prog-tabs, .volo-scelta, #agFoglio, #agVelo, input, textarea, .mappa-g, .tr-mappa')) return;
  if (AG.edit && e.target.closest('#agenda .ag-bl, #agenda [data-tirac]')) return;
  const t = e.touches[0]; SWIPE = { x: t.clientX, y: t.clientY, ts: Date.now() };
}, { passive: true });
document.addEventListener('touchend', (e) => {
  const s0 = SWIPE; SWIPE = null;
  if (s0 && s0.tappa) { // tappe: scorrere a destra o a sinistra cambia scheda
    if (rotta.nome !== 'tappa') return;
    const t = e.changedTouches[0], dx = t.clientX - s0.x, dy = t.clientY - s0.y;
    if (Date.now() - s0.ts > 700 || Math.abs(dx) < 70 || Math.abs(dx) < 2 * Math.abs(dy)) return;
    const bb = [...document.querySelectorAll('.schede-tappa button')], i = bb.findIndex((b) => b.classList.contains('on')), b = bb[i + (dx < 0 ? 1 : -1)];
    if (!b) return;
    attivaSchedaTappa(b.dataset.v);
    const p = document.querySelector('.pan-tappa:not([hidden])'); if (p) { p.classList.remove('swipe-sx', 'swipe-dx'); void p.offsetWidth; p.classList.add(dx < 0 ? 'swipe-sx' : 'swipe-dx'); }
    const f = $('.fascia'); if (f) { const y = f.offsetTop + f.offsetHeight - 60; if (window.scrollY > y) window.scrollTo(0, y); }
    return;
  }
  if (!s0 || AG.drag || AG.press || rotta.nome !== 'itinerari') return;
  const t = e.changedTouches[0], dx = t.clientX - s0.x, dy = t.clientY - s0.y;
  if (Date.now() - s0.ts > 700 || Math.abs(dx) < 70 || Math.abs(dx) < 2 * Math.abs(dy)) return;
  const i = CONT.giorni.findIndex((g) => g.data === AG.data), g = CONT.giorni[i + (dx < 0 ? 1 : -1)];
  if (!g) return;
  const v = $('#vista'); if (v) { v.classList.remove('swipe-sx', 'swipe-dx'); void v.offsetWidth; v.classList.add(dx < 0 ? 'swipe-sx' : 'swipe-dx'); }
  location.hash = '#itinerari/' + g.data;
}, { passive: true });
let AG_EVID = null;
// Sola lettura (predefinita): toccare un blocco ne mostra le informazioni; per cambiare il programma serve "Modifica".
document.addEventListener('click', (e) => {
  if (AG.edit || !e.target.closest) return;
  const n = e.target.closest('#agenda .ag-bl[data-id]'); if (!n) return;
  const g = agGiorno(), it = g && agDati(g).b[n.dataset.id]; if (!it) return;
  const x = (AG.calc ? AG.calc.out : []).find((o) => o.k === it.id) || { t: 0 }, t = tappa(it.tappa);
  // Popup del posto, con in testa l'orario nel programma e la nota del coordinatore.
  if (it.rif && postoSosta(it.rif)) { const r = normSosta(it.rif); apriPopup(r.tappa + '|' + r.id, '<p class="pop-prog">Nel programma: ' + (it.t === 'notte' ? esc(it.n) : hhmm(arrot(x.t)) + (it.dur ? '–' + hhmm(arrot(x.t + it.dur)) : '')) + (it.nota ? '. ' + esc(it.nota) : '') + '</p>'); return; }
  agFoglio('<h3>' + esc(it.n) + '</h3><p>' + (t ? esc(t.nome) + ' · ' : '') + (it.t === 'notte' ? '' : hhmm(arrot(x.t)) + (it.dur ? '–' + hhmm(arrot(x.t + it.dur)) : '')) + '</p>' + (it.nota ? '<p class="tenue">' + esc(it.nota) + '</p>' : '') + (!superadmin() ? ((it.t === 'pasto' || it.t === 'pausa') ? '<p class="tenue">Il luogo non è indicato.</p>' : '') : (it.t === 'pasto' || it.t === 'pausa') ? '<p class="tenue">Il luogo non è indicato: puoi sceglierlo tu' + (progMio(g) ? '' : ' in una tua copia (l\'originale non cambia)') + '.</p>' : '<p class="tenue">Per cambiarlo tocca "Modifica" sopra il programma.</p>') + '<div class="fila" style="margin-top:12px">' + (superadmin() && (it.t === 'pasto' || it.t === 'pausa') ? '<button class="btn" data-az="agLuogo" data-id="' + esc(it.id) + '">' + ICO.piu + 'Aggiungi il luogo</button>' : '') + '<button class="btn chiaro" data-az="agChiudi" data-forza="1">Chiudi</button></div>');
});
document.addEventListener('click', (e) => { const a = e.target.closest && e.target.closest('a[data-evid]'); if (a) AG_EVID = a.dataset.evid; });
function disegnaAgenda() {
  const A = $('#agenda'), g = agGiorno(); if (!A || !g) return;
  const d = AG.locale || agDati(g);
  ROTTE_CHIEDI = true; const C = calcolaAgenda(g, d); ROTTE_CHIEDI = false; AG.calc = C;
  const part = d.b.partenza, min0 = Math.floor(((part ? part.ora : 510) - 30) / 60) * 60, max = Math.ceil((C.fine + 30) / 60) * 60;
  // Ogni città ha un'intestazione: da lì in giù tutto scende della sua altezza.
  // Anche il blocco della partenza ha la sua altezza: quello che viene dopo scende.
  const teste = C.gruppi.map((x) => x.t0), y0 = (t) => (t - min0) * AG_PPM + 10, tp = part ? part.ora : null;
  const sotto = (t, incl) => teste.filter((h) => (incl ? h <= t : h < t)).length;
  // I blocchi corti hanno un'altezza minima per leggersi: quello che viene dopo scende di quanto serve.
  // I luoghi da alba o tramonto mostrano anche il perché: serve più spazio.
  const conMotivo = (x) => x.it && (x.it.tram || x.it.alba) && x.it.rif && (postoSosta(x.it.rif) || {}).ideale;
  const minimo = (x) => x.it && (x.it.t === 'partenza' || x.it.t === 'notte') ? 38 : x.sp ? 26 : conMotivo(x) ? 92 : x.it ? 52 : 0;
  const extra = C.out.filter((x) => minimo(x) && !x.gap).map((x) => ({ fine: x.t + x.dur, px: Math.max(0, minimo(x) - x.dur * AG_PPM), stretto: !x.dur })).filter((e) => e.px > 0);
  const piu = (t) => extra.reduce((s, e) => s + ((e.stretto ? t > e.fine : t >= e.fine) ? e.px : 0), 0);
  const y = (t, incl) => y0(t) + AG_TESTA * sotto(t, incl !== false) + piu(t);
  // Un blocco che comincia alla stessa ora della partenza va sotto di lei (la partenza dura zero ma ha la sua altezza).
  const yDopo = (t) => y(t) + extra.reduce((s, e) => s + (e.stretto && e.fine === t ? e.px : 0), 0);
  A.style.height = y(max) + 30 + 'px';
  // Da posizione a ora (per trascinare un blocco a un orario): y cresce col tempo, si cerca per bisezione.
  A.classList.toggle('sola-lettura', !AG.edit);
  AG.yInv = (py) => { let a = min0, b2 = max + 120; while (b2 - a > 1) { const m = (a + b2) >> 1; if (y(m) <= py) a = m; else b2 = m; } return a; };
  const vivi = new Set();
  const nodo = (k, cls) => { let el = A.querySelector('[data-k="' + k + '"]'); if (!el) { el = document.createElement('div'); el.dataset.k = k; A.appendChild(el); } el.className = cls + (k === AG.evid && Date.now() < AG.evidFino ? ' ag-evid' : ''); vivi.add(el); return el; };
  for (let ora = min0; ora <= max; ora += 60) { const o = nodo('h' + ora, 'ag-ora'); o.style.top = yDopo(ora) + 'px'; o.textContent = hhmm(ora); nodo('r' + ora, 'ag-riga').style.top = yDopo(ora) + 'px'; }
  // Righe ogni quarto d'ora (e l'etichetta delle mezz'ore): la scala si allarga dove ci sono intestazioni e blocchi corti,
  // così si legge l'ora giusta anche a metà di un'ora.
  for (let q = min0 + 15; q < max; q += 15) { if (q % 60 === 0) continue; nodo('r' + q, 'ag-riga q' + (q % 30 === 0 ? ' mezza' : '')).style.top = yDopo(q) + 'px'; if (q % 30 === 0) { const o = nodo('h' + q, 'ag-ora mezza'); o.style.top = yDopo(q) + 'px'; o.textContent = hhmm(q); } }
  if (C.tram) { const tl = nodo('tram', 'ag-tram'); tl.style.top = y(C.tram) + 'px'; tl.innerHTML = '<span>tramonto</span>'; }
  // Alba nella città da cui si parte (la mattina), se cade dentro la scala del giorno.
  { const tA = tappa((part && part.tappa) || g.tappe[0]), alba = tA ? aMin(sole(g.data, tA.lat, tA.lon, true)) : null;
    if (alba && alba >= min0 && alba <= max) { const al = nodo('alba', 'ag-tram ag-alba'); al.style.top = y(alba) + 'px'; al.innerHTML = '<span>alba</span>'; } }
  // Colonne: scala delle ore (0–58), città da AG_X0, blocchi più dentro la città; a destra la colonna delle luci per le foto.
  const FOTO = 30, X_CITTA = 64, X_BLOCCO = X_CITTA + 14, X_TRATTO = X_CITTA + 4;
  const W = A.clientWidth - X_BLOCCO - FOTO - 10, me = io().id;
  // Colonna a destra: le luci per fotografare (alba, ora d'oro, ora blu) della città di partenza la mattina e d'arrivo la sera.
  { const tM = tappa((part && part.tappa) || g.tappe[0]), tS = tappa(C.arrivo.id) || tM, fM = tM && finestre(tM, g.data), fS = tS && finestre(tS, g.data);
    const fasce = [];
    if (fM) fasce.push(['alba', 'alba', fM.alba], ['oro', 'oro', fM.oro1]);
    if (fS) fasce.push(['oro2', 'oro', fS.oro2], ['blu', 'blu', fS.blu]);
    const NOMI = { alba: 'Alba', oro: 'Ora d\'oro', blu: 'Ora blu' };
    fasce.forEach(([k, tipo, [a, b]]) => {
      const da = Math.max(a, min0), a2 = Math.min(b, max); if (a2 - da < 5) return;
      const el = nodo('foto-' + k, 'ag-foto ' + tipo); const top = y(da), alto = Math.max(y(a2) - top, 16);
      Object.assign(el.style, { top: top + 'px', height: alto + 'px', width: FOTO - 6 + 'px' });
      el.title = NOMI[tipo] + ' ' + hhmm(Math.round(a)) + '–' + hhmm(Math.round(b));
      el.dataset.az = 'agFoto'; el.setAttribute('role', 'button'); el.setAttribute('aria-label', el.title);
      const hh = '<span>' + tipo + ' ' + hhmm(Math.round(a)) + (alto >= 100 ? '–' + hhmm(Math.round(b)) : '') + '</span>'; if (el.innerHTML !== hh) el.innerHTML = hh;
    });
    const ti = nodo('foto-t', 'ag-foto-t'); ti.style.width = FOTO + 'px'; ti.title = 'Le luci migliori per le foto'; if (!ti.innerHTML) ti.innerHTML = ICO.foto;
  }
  // Sfondo e intestazione di ogni città.
  C.gruppi.forEach((gr) => {
    const t = tappa(gr.tid), top = y(gr.t0) - AG_TESTA, fine = Math.max(y(gr.t1, false), top + AG_TESTA + 6) + (gr.tid === C.arrivo.id ? 40 : 0);
    const bg = nodo('bg-' + gr.tid, 'ag-citta' + (gr.vuota ? ' vuota' : '')); bg.dataset.tappa = gr.tid;
    Object.assign(bg.style, { top: top + 'px', height: fine - top + 4 + 'px', left: X_CITTA + 'px', width: W + (X_BLOCCO - X_CITTA) + 8 + 'px' }); bg.style.setProperty('--citta', t.colore);
    const ultima = gr.tid === C.arrivo.id;
    const hh = '<div class="ag-citta-t"><b><a class="ag-link" href="#tappa/' + esc(gr.tid) + '" data-pop="' + esc(gr.tid) + '">' + esc(t.nome) + '</a></b><span>' + (gr.vuota && !ultima ? 'di passaggio' : hhmm(arrot(gr.t0)) + (gr.fine > gr.t0 ? '–' + hhmm(arrot(gr.fine)) : '')) + '</span>' +
      '<button class="ag-piu" data-az="agAggiungi" data-tappa="' + esc(gr.tid) + '" aria-label="Aggiungi a ' + esc(t.nome) + '">' + ICO.piu + '</button></div>';
    if (bg.innerHTML !== hh) bg.innerHTML = hh;
    // Maniglia in fondo alla città: tirandola si resta di più (tempo libero) e il trasferimento dopo scende.
    if (!(gr.vuota && !ultima)) { const m = nodo('tc-' + gr.tid, 'ag-citta-tira'); m.dataset.tirac = gr.tid; m.title = 'Tira per restare di più a ' + t.nome; m.style.setProperty('--citta', t.colore); Object.assign(m.style, { top: top + (fine - top) - 7 + 'px', left: X_CITTA + 'px', width: W + (X_BLOCCO - X_CITTA) + 8 + 'px' }); if (!m.innerHTML) m.innerHTML = '<i></i>'; }
  });
  C.out.forEach((x) => {
    if (x.gruppo) return;
    if (x.gap) {
      if (x.dur < 20) return;
      const v = nodo(x.k, 'ag-vuoto'); v.dataset.az = 'agAggiungi'; v.dataset.tappa = x.tappa; v.dataset.prima = x.prima; v.setAttribute('role', 'button'); v.setAttribute('aria-label', 'Aggiungi qualcosa alle ' + hhmm(arrot(x.t)));
      Object.assign(v.style, { top: y(x.t) + 2 + 'px', height: Math.max(y(x.t + x.dur, false) - y(x.t) - 4, 18) + 'px', left: X_BLOCCO + 'px', width: W + 'px' });
      const vh = '<span>' + ICO.piu + 'Libero ' + fmtMin(arrot(x.dur)) + ': aggiungi qui</span>'; if (v.innerHTML !== vh) v.innerHTML = vh;
      return;
    }
    let cls = 'ag-bl', hh = '';
    if (x.sp) { cls += ' sp'; hh = '<span role="button" tabindex="0" aria-label="Vedi il tratto sulla mappa">' + (x.sp.tipo === 'piedi' ? 'A piedi' : x.sp.tuk ? 'Tuk-tuk' : 'Pulmino') + ' · ' + fmtMin(x.dur) + ' · ' + fmtDist(x.sp.km) + (x.sp.sosta ? ' · con una sosta di ' + fmtMin(x.sp.sosta) : '') + (x.sp.co ? ' · da programma' : x.sp.g ? '' : ' · stima') + '</span>'; }
    else if (x.attesa) { cls += ' attesa'; hh = '<span>' + esc(x.perche) + ' · ' + fmtMin(arrot(x.attesa)) + '</span>'; }
    else {
      const it = x.it, nuovo = it.mod && it.mod.u !== me && Date.now() - it.mod.ts < 8000, segno = it.t === 'partenza' || it.t === 'notte';
      cls += ' ' + it.t + (C.avv.some((a) => a.id === it.id) ? ' male' : '') + (AG.drag && AG.drag.id === it.id ? ' trascina' : '') + (AG.sel === it.id ? ' premuto' : '');
      const ideale = it.tram && C.tram ? ' · tramonto ' + hhmm(C.tram) : it.alba ? ' · alba ' + hhmm(aMin(sole(g.data, tappa(it.tappa).lat, tappa(it.tappa).lon, true))) : '';
      const pr = (it.tram || it.alba) && it.rif && postoSosta(it.rif), motivo = pr && pr.ideale ? '<em class="ag-perche">' + esc(pr.ideale.split(/[.;]/)[0]) + '.</em>' : '';
      const sch = it.rif && postoSosta(it.rif) ? hrefPosto(normSosta(it.rif).tappa, normSosta(it.rif).id) : null;
      hh = '<b>' + (sch ? '<span class="ag-link" role="link" data-href="' + esc(sch) + '" data-pop="' + esc(normSosta(it.rif).tappa + '|' + normSosta(it.rif).id) + '">' + esc(it.n) + '</span>' : esc(it.n)) + '</b><small>' + (it.nonPrima && !it.lock && it.t !== 'notte' ? '⇣ ' : '') + (it.t === 'notte' ? (it.rif ? '' : 'tocca per scegliere l\'albergo') : hhmm(arrot(x.t)) + (it.dur ? '–' + hhmm(arrot(x.t + it.dur)) + ' · ' + durTesto(it) : '') + ideale) + '</small>' + motivo +
        (it.lock && vistaDi(g) !== 'coord' ? '<span class="ag-lock" aria-label="Orario fissato">' + ICO.lucchetto + '</span>' : '') +
        (!segno ? '<div class="ag-tira" data-tira="' + esc(it.id) + '" aria-hidden="true"><i></i></div>' : '') +
        (nuovo ? '<span class="ag-di" style="background:' + colorePers(it.mod.u) + '">' + esc((it.mod.n || '?')[0]) + '</span>' : '');
      if (nuovo) setTimeout(() => { if (rotta.nome === 'itinerari') disegnaAgenda(); }, 8200);
    }
    const el = nodo(x.k, cls);
    if (x.it) { el.dataset.id = x.it.id; el.dataset.tappa = x.it.tappa || ''; el.style.setProperty('--c', x.it.col || (tappa(x.it.tappa) || {}).colore || 'var(--indaco)'); el.setAttribute('role', 'button'); el.tabIndex = 0; el.setAttribute('aria-label', x.it.n + (x.it.t === 'notte' ? '' : ', ' + hhmm(arrot(x.t)))); }
    // Gli spostamenti tra una città e l'altra stanno fuori dagli sfondi: non scendono con l'intestazione che li segue.
    const fisso = x.it && (x.it.t === 'partenza' || x.it.t === 'notte');
    const top = x.sp ? (x.t === tp ? y(x.t, true) + 38 : y(x.t, false)) : fisso ? y(x.t) : yDopo(x.t);
    // L'altezza segue la stessa scala degli orari a sinistra (che si allarga per intestazioni e blocchi corti):
    // così un blocco finisce all'altezza della sua ora di fine.
    const alto = fisso ? 34 : Math.max(y(x.t + x.dur, false) - top - 3, minimo(x) - 3);
    if (!(AG.drag && x.it && AG.drag.id === x.it.id)) el.style.top = top + 'px';
    Object.assign(el.style, { left: (x.sp ? X_TRATTO : X_BLOCCO) + 'px', width: (x.sp ? W + (X_BLOCCO - X_TRATTO) + 4 : W) + 'px', height: alto + 'px' });
    if (el.innerHTML !== hh) el.innerHTML = hh;
  });
  A.querySelectorAll('[data-k]').forEach((el) => { if (!vivi.has(el)) el.remove(); });
  const ga = C.gruppi.find((x) => x.tid === C.arrivo.id), R = $('#agRiep');
  if (R) R.innerHTML = '<div><b>' + hhmm(part ? part.ora : 510) + '</b><span>' + (C.trasf ? 'partenza' : 'si esce') + '</span></div>' +
    '<div><b>' + (C.trasf && ga ? hhmm(arrot(ga.t0)) : hhmm(arrot(ga && ga.fine != null ? ga.fine : C.fine))) + '</b><span>' + (C.trasf && ga ? 'arrivo a ' + esc(C.arrivo.nome) : 'fine della cena') + '</span></div>' +
    '<div><b>' + fmtMin(arrot(C.guida)) + '</b><span>di pulmino' + (C.strada ? ', ' + Math.round(C.strada) + ' km' : '') + '</span></div>';
  const AV = $('#agAvvisi'); if (AV) AV.innerHTML = C.avv.map((a) => '<li>' + esc(a.txt) + '</li>').join('');
  const CH = $('#agChi'); if (CH) { const pr = presentiDi(g.data); CH.innerHTML = pr.map((p) => '<span class="ag-av" style="background:' + colorePers(p.u) + '" title="' + esc(p.u === me ? 'Tu' : p.n) + ' sta guardando">' + esc((p.u === me ? 'Tu' : p.n || '?')[0]) + '</span>').join(''); }
  const AN = $('#agAnn'); if (AN) AN.disabled = !AG.storia.some((s) => s.data === g.data);
  // Arrivando dal "in programma" di un luogo: il suo blocco si vede e si evidenzia per un momento.
  if (AG_EVID) { const k = AG_EVID, n = A.querySelector('[data-k="' + k + '"]'); AG_EVID = null; if (n) { AG.evid = k; AG.evidFino = Date.now() + 2500; n.classList.add('ag-evid'); setTimeout(() => n.scrollIntoView({ block: 'center', behavior: 'smooth' }), 150); setTimeout(() => { const m = A.querySelector('[data-k="' + k + '"]'); if (m) m.classList.remove('ag-evid'); }, 2600); } }
  const M = $('#agMappa'); if (M) { const u = urlPercorso(C.out.filter((x) => x.it && x.it.rif).map((x) => x.it.rif)); M.innerHTML = u ? '<a class="mappa" href="' + esc(u) + '" target="_blank" rel="noopener">' + ICO.mappa + 'La giornata su Google Maps</a>' : ''; }
}

/* ---------- Tocco: premi a lungo (dito) o trascina (mouse) per spostare, barretta per la durata, tocco breve per il foglio ---------- */
// Durata del blocco; per le visite anche il tempo di visita stimato del luogo.
function durTesto(it) {
  const p = it.t === 'visita' && it.rif && postoSosta(it.rif), st = p ? p.dur || 60 : null;
  if (!st) return fmtMin(it.dur);
  return it.dur === st ? fmtMin(it.dur) + ' (stimato)' : fmtMin(it.dur) + ' · stimato ' + fmtMin(st);
}
function filaCitta(d, tid) { return Object.values(d.b).filter((x) => x && x.tappa === tid && x.t !== 'partenza' && x.t !== 'notte').sort((a, b) => a.pos - b.pos); }
function agInizio(e) {
  const A = e.target.closest && e.target.closest('#agenda'); if (!A || e.target.closest('.ag-piu')) return;
  if (!AG.edit) return; // sola lettura: si tocca e basta (vedi il clic sotto)
  const g = agGiorno(); if (!g) return;
  const tc = e.target.closest('[data-tirac]');
  if (tc) { AG.locale = JSON.parse(JSON.stringify(agDati(g))); AG.locale.citta = AG.locale.citta || {}; const l0 = (AG.locale.citta[tc.dataset.tirac] || {}).libero || 0; AG.press = { citta: tc.dataset.tirac, y0: e.clientY, l0 }; try { tc.setPointerCapture(e.pointerId); } catch (er) {} e.preventDefault(); return; }
  const tira = e.target.closest('[data-tira]');
  if (tira) { AG.locale = JSON.parse(JSON.stringify(agDati(g))); const it = AG.locale.b[tira.dataset.tira]; AG.press = { tira: it, y0: e.clientY, d0: it.dur }; try { tira.setPointerCapture(e.pointerId); } catch (er) {} e.preventDefault(); return; }
  const bl = e.target.closest('.ag-bl[data-id]'); if (!bl) return;
  const mouse = e.pointerType === 'mouse';
  AG.press = { id: bl.dataset.id, x0: e.clientX, y0: e.clientY, el: bl, mouse, t: mouse ? 0 : setTimeout(() => agDrag(e), 320) };
  if (mouse) e.preventDefault();
}
function agDrag(e) {
  const p = AG.press, g = agGiorno(); if (!p || !g) return;
  const d = agDati(g), it = d.b[p.id];
  if (!it || it.t === 'partenza' || it.t === 'notte' || it.lock) { p.bloccato = true; if (it && it.lock) toast('È fissato: toccalo e sbloccalo per spostarlo.'); return; }
  if (navigator.vibrate) try { navigator.vibrate(15); } catch (er) {}
  AG.locale = JSON.parse(JSON.stringify(d));
  AG.drag = { id: p.id, dy: p.y0 - p.el.getBoundingClientRect().top, y: p.y0, tappa: it.tappa };
  disegnaAgenda();
  // Orari e scala fotografati all'inizio: durante il trascinamento gli altri blocchi si spostano, i riferimenti no.
  AG.drag.inv = AG.yInv; AG.drag.t0 = {}; AG.calc.out.forEach((o) => { if (o.k) AG.drag.t0[o.k] = o.t; });
  agScorri();
}
function agMuovi(e) {
  const p = AG.press; if (!p) return;
  if (p.tira) { const d = Math.max(15, Math.round((p.d0 + (e.clientY - p.y0) / AG_PPM) / 15) * 15); if (d !== p.tira.dur) { p.tira.dur = d; disegnaAgenda(); } return; }
  if (p.citta) { const l = Math.max(0, Math.round((p.l0 + (e.clientY - p.y0) / AG_PPM) / 15) * 15), c = AG.locale.citta; if (l !== ((c[p.citta] || {}).libero || 0)) { c[p.citta] = Object.assign({}, c[p.citta], { libero: l }); disegnaAgenda(); } return; }
  if (!AG.drag) {
    const mosso = Math.hypot(e.clientX - p.x0, e.clientY - p.y0);
    if (p.mouse) { if (mosso > 6 && !p.bloccato) agDrag(e); if (!AG.drag) return; }
    else { if (mosso > 10) { clearTimeout(p.t); AG.press = null; } return; }
  }
  AG.drag.y = e.clientY; agRiordina();
}
function agRiordina() {
  const A = $('#agenda'), D = AG.drag, el = A && A.querySelector('[data-k="' + D.id + '"]'); if (!el) return;
  const top = D.y - A.getBoundingClientRect().top - D.dy; el.style.top = top + 'px';
  const d = AG.locale, me = d.b[D.id], yC = top + 20;
  // Pause e pasti possono passare a un'altra città (quella sotto il dito); le visite restano nella loro.
  if (me.t === 'pausa' || me.t === 'pasto') {
    const bg = [...A.querySelectorAll('.ag-citta')].find((n) => yC >= n.offsetTop && yC <= n.offsetTop + n.offsetHeight);
    if (bg && bg.dataset.tappa !== me.tappa) { me.tappa = bg.dataset.tappa; if (me.rif && me.rif.tappa !== me.tappa) { delete me.rif; } me.c = null; me.pos = 1e5; D.tappa = me.tappa; }
  }
  // L'ora sotto il blocco, a scatti di 15 minuti: il blocco comincia non prima di quell'ora (e gli altri si spostano).
  const tF = Math.round((D.inv || AG.yInv)(top) / 15) * 15;
  const inizio = (x) => (D.t0 && D.t0[x.id] != null ? D.t0[x.id] : 0);
  const fila = filaCitta(d, D.tappa), altri = fila.filter((x) => x !== me);
  const i = altri.filter((x) => inizio(x) < tF).length;
  const nuovo = altri.slice(); nuovo.splice(i, 0, me);
  const cambia = nuovo.some((x, j) => x !== fila[j]) || me.pos === 1e5 || me.nonPrima !== tF;
  if (cambia) { nuovo.forEach((x, j) => { x.pos = (j + 1) * 10; }); me.nonPrima = tF; disegnaAgenda(); }
  const sm = el.querySelector('small'); if (sm) sm.textContent = 'inizio ' + hhmm(Math.max(tF, (AG.calc.out.find((q) => q.k === me.id) || {}).t || tF)) + ' · ' + durTesto(me);
}
function agScorri() { if (!AG.drag) return; const m = 90; if (AG.drag.y < m) { window.scrollBy(0, -10); agRiordina(); } else if (AG.drag.y > innerHeight - m - 70) { window.scrollBy(0, 10); agRiordina(); } requestAnimationFrame(agScorri); }
function agFine(e) {
  const p = AG.press; if (!p) return; clearTimeout(p.t); AG.press = null;
  const g = agGiorno(); if (!g) return;
  if (p.tira) { const dur = p.tira.dur, id = p.tira.id; AG.locale = null; if (dur !== p.d0) agScrivi(g, { ['b/' + id + '/dur']: dur }); disegnaAgenda(); return; }
  if (p.citta) { const l = ((AG.locale.citta || {})[p.citta] || {}).libero || 0; AG.locale = null; if (l !== p.l0) { agScrivi(g, { ['citta/' + p.citta + '/libero']: l || null }); if (l > p.l0) toast('Più tempo a ' + tappa(p.citta).nome + ': ' + fmtMin(l) + ' in più.'); } disegnaAgenda(); return; }
  if (AG.drag) {
    const D = AG.drag, loc = AG.locale; AG.drag = null; AG.locale = null;
    const me = loc.b[D.id], vero = agDati(g), orig = vero.b[D.id];
    const fila = filaCitta(loc, me.tappa), i = fila.findIndex((x) => x.id === D.id);
    const prima = fila.slice(0, i).reverse().find((x) => vero.b[x.id]), dopo = fila.slice(i + 1).find((x) => vero.b[x.id]);
    const cambiaCitta = orig.tappa !== me.tappa, cambiaOrdine = filaCitta(vero, me.tappa).map((x) => x.id).join() !== fila.map((x) => x.id).join(), cambiaOra = (orig.nonPrima || null) !== (me.nonPrima || null);
    if (orig && (cambiaCitta || cambiaOrdine || cambiaOra)) {
      const patch = cambiaOrdine || cambiaCitta ? { ['b/' + D.id + '/pos']: posTra(prima ? vero.b[prima.id].pos : null, dopo ? vero.b[dopo.id].pos : null) } : {};
      if (cambiaOra) patch['b/' + D.id + '/nonPrima'] = me.nonPrima;
      if (cambiaCitta) { patch['b/' + D.id + '/tappa'] = me.tappa; patch['b/' + D.id + '/c'] = null; if (orig.rif && orig.rif.tappa !== me.tappa) patch['b/' + D.id + '/rif'] = null; toast(me.n + ': ora a ' + tappa(me.tappa).nome + '.'); }
      agScrivi(g, patch);
    }
    disegnaAgenda(); return;
  }
  // Il nome di un posto porta alla sua scheda nella tappa; il resto del blocco apre il foglio.
  const lk = e.target.closest && e.target.closest('.ag-bl .ag-link[data-href]');
  if (lk && !p.bloccato && e.type === 'pointerup' && Math.abs(e.clientY - p.y0) < 10) { apriPopup(lk.dataset.pop); return; }
  if (!p.bloccato && e.type === 'pointerup') agApri(p.id);
}
// Premendo a lungo il telefono aprirebbe il menu (copia, seleziona…): nell'agenda no.
document.addEventListener('contextmenu', (e) => { if (e.target.closest && e.target.closest('#agenda')) e.preventDefault(); });
document.addEventListener('pointerdown', agInizio);
window.addEventListener('pointermove', agMuovi);
window.addEventListener('pointerup', agFine);
window.addEventListener('pointercancel', (e) => { if (AG.press && !AG.drag && !AG.press.tira && !AG.press.citta) { clearTimeout(AG.press.t); AG.press = null; } else agFine(e); });
document.addEventListener('touchmove', (e) => { if (AG.drag || (AG.press && (AG.press.tira || AG.press.citta))) e.preventDefault(); }, { passive: false });
document.addEventListener('keydown', (e) => { const bl = e.target.closest && e.target.closest('#agenda .ag-bl[data-id]'); if (bl && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); agApri(bl.dataset.id); } });

// Conferma nel foglio in basso, al posto della finestra del browser (che mostra il titolo del sito).
let CONFERMA = null;
function chiediConferma(domanda, spiega, si, fn) {
  CONFERMA = fn;
  agFoglio('<h3>' + esc(domanda) + '</h3>' + (spiega ? '<p>' + esc(spiega) + '</p>' : '') + '<div class="fila" style="margin-top:12px"><button class="btn pericolo" data-az="agConfSi">' + esc(si) + '</button><button class="btn chiaro" data-az="agChiudi" data-forza="1">Annulla</button></div>');
}
/* ---------- Tratto in pulmino o a piedi: mappa del solo tratto e tempi di Google per quel giorno e quell'ora ---------- */
document.addEventListener('click', (e) => { const n = e.target.closest && e.target.closest('#agenda .sp[data-k]'); if (n && !AG.drag) apriTratto(n.dataset.k); });
document.addEventListener('keydown', (e) => { if (e.key !== 'Enter') return; const n = e.target.closest && e.target.closest('#agenda .sp[data-k]'); if (n) apriTratto(n.dataset.k); });
let TRATTO = null;
function nomeVicino(out, i, passo) { for (let j = i + passo; j >= 0 && j < out.length; j += passo) { const o = out[j]; if (o.it) return o.it.t === 'partenza' ? (tappa(o.it.tappa) || {}).nome || 'partenza' : o.it.n; } return ''; }
function apriTratto(k) {
  const g = agGiorno(), C = AG.calc; if (!g || !C) return;
  const i = C.out.findIndex((o) => o.k === k), o = C.out[i]; if (!o || !o.da || !o.a) return;
  TRATTO = { g, da: o.da, a: o.a, ora: Math.floor(o.t / 15) * 15, ora0: Math.floor(o.t / 15) * 15, tipo: o.sp.tipo, nDa: nomeVicino(C.out, i, -1), nA: nomeVicino(C.out, i, 1), stima: o.sp };
  disegnaTratto(); calcolaTratto();
}
function disegnaTratto() {
  const T = TRATTO; if (!T) return;
  const r = T.ris, quando = fmtBreve.format(dataDa(T.g.data)) + ', partenza alle ' + hhmm(T.ora);
  const url = 'https://www.google.com/maps/dir/?api=1&origin=' + T.da.join(',') + '&destination=' + T.a.join(',') + '&travelmode=' + (T.tipo === 'piedi' ? 'walking' : 'driving');
  agFoglio('<div class="pop"><h3>' + esc(T.nDa) + ' → ' + esc(T.nA) + '</h3><p class="tenue">' + (T.tipo === 'piedi' ? 'A piedi' : T.stima && T.stima.tuk ? 'In tuk-tuk' : 'In pulmino') + ' · ' + esc(quando) + '</p>' +
    '<div id="trMappa" class="tr-mappa"><p class="tenue">Carico la mappa…</p></div>' +
    '<div class="tr-tempi">' + (r && r.min ? '<p><b>Circa ' + fmtMin(Math.round(r.min / 5) * 5) + '</b> · ' + fmtDist(r.km) + ' <span class="tenue">(Google Maps' + (r.traffico ? ', col traffico previsto' : '') + ')</span></p>' + (r.senza && Math.abs(r.senza - r.min) >= 5 ? '<p class="tenue">Senza traffico circa ' + fmtMin(Math.round(r.senza / 5) * 5) + '.</p>' : '')
      : T.err ? '<p>' + esc(T.err) + '</p>' : '<p class="tenue">Chiedo a Google Maps i tempi per questo giorno e quest\'ora…</p>') +
    (T.stima.co ? '<p class="tenue">Nel programma: <b>' + fmtMin(T.stima.min) + '</b> · ' + fmtDist(T.stima.km) + ', il tempo da programma (comprende le soste lungo la strada).</p>' : '<p class="tenue">Nel programma: circa ' + fmtMin(T.stima.min) + ', ' + fmtDist(T.stima.km) + ' (stima dell\'app).</p>') + '</div>' +
    '<div class="fila"><button class="btn chiaro" data-az="agTrOra" data-v="-60">−1 h</button><button class="btn chiaro" data-az="agTrOra" data-v="-15">−15</button><button class="btn chiaro" data-az="agTrOra" data-v="15">+15</button><button class="btn chiaro" data-az="agTrOra" data-v="60">+1 h</button></div>' +
    (T.ora !== T.ora0 ? '<p class="tenue">Prova a un\'altra ora: il programma non cambia (parte alle ' + hhmm(T.ora0) + ').</p>' : '') +
    '<div class="fila" style="margin-top:10px"><a class="btn chiaro" href="' + esc(url) + '" target="_blank" rel="noopener">Apri in Google Maps</a><button class="btn chiaro" data-az="agChiudi" data-forza="1">Chiudi</button></div></div>');
  montaMappaTratto();
}
async function calcolaTratto() {
  const T = TRATTO; if (!T) return; T.ris = null; T.err = '';
  if (!PLACES_KEY || !navigator.onLine) { T.err = 'Senza rete non posso chiedere i tempi a Google Maps.'; disegnaTratto(); return; }
  const punto = (c) => ({ location: { latLng: { latitude: c[0], longitude: c[1] } } });
  const quando = T.g.data + 'T' + hhmm(T.ora).padStart(5, '0') + ':00+05:30', futuro = new Date(quando) > new Date(), auto = T.tipo !== 'piedi';
  const chiedi = async (conTraffico) => {
    const r = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': PLACES_KEY, 'X-Goog-FieldMask': 'routes.duration,routes.staticDuration,routes.distanceMeters,routes.polyline.encodedPolyline' },
      body: JSON.stringify(Object.assign({ origin: punto(T.da), destination: punto(T.a), travelMode: auto ? 'DRIVE' : 'WALK', languageCode: 'it' }, conTraffico ? { routingPreference: 'TRAFFIC_AWARE', departureTime: quando } : {})) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error((j.error && (j.error.status + ': ' + (j.error.message || ''))) || ('errore ' + r.status));
    return j.routes && j.routes[0];
  };
  try {
    let ro = null, traffico = false, errT = null;
    if (auto && futuro) { try { ro = await chiedi(true); traffico = true; } catch (e) { errT = e; } }
    if (!ro) ro = await chiedi(false);
    if (TRATTO !== T) return;
    if (!ro || !ro.duration) { T.err = 'Google Maps non ha trovato una strada.'; }
    else {
      T.ris = { min: parseInt(ro.duration, 10) / 60, senza: ro.staticDuration ? parseInt(ro.staticDuration, 10) / 60 : null, km: (ro.distanceMeters || 0) / 1000, traffico, linea: ro.polyline && ro.polyline.encodedPolyline };
      // Il tempo vale anche per il programma, se è l'ora prevista
    }
  } catch (e) { if (TRATTO === T) T.err = 'Google Maps non ha risposto: ' + e.message; }
  if (TRATTO === T) disegnaTratto();
}
// Polilinea codificata di Google → [[lat, lng], …]
function decodificaLinea(s) {
  const pts = []; let i = 0, lat = 0, lng = 0;
  while (i < s.length) { for (const c of [0, 1]) { let r = 0, sh = 0, b; do { b = s.charCodeAt(i++) - 63; r |= (b & 31) << sh; sh += 5; } while (b >= 32); const d = r & 1 ? ~(r >> 1) : r >> 1; if (c) lng += d; else lat += d; } pts.push({ lat: lat / 1e5, lng: lng / 1e5 }); }
  return pts;
}
async function montaMappaTratto() {
  const box = $('#trMappa'), T = TRATTO; if (!box || !T) return;
  try { await caricaMaps(); } catch (e) { box.innerHTML = '<p class="tenue">La mappa non si è caricata (serve la rete).</p>'; return; }
  if (!document.body.contains(box)) return;
  box.innerHTML = '';
  const m = new google.maps.Map(box, { disableDefaultUI: true, zoomControl: true, gestureHandling: 'greedy', clickableIcons: false });
  const pA = { lat: T.da[0], lng: T.da[1] }, pB = { lat: T.a[0], lng: T.a[1] };
  const pts = T.ris && T.ris.linea ? decodificaLinea(T.ris.linea) : [pA, pB];
  new google.maps.Polyline({ map: m, path: pts, strokeColor: '#24306b', strokeOpacity: T.ris ? 0.9 : 0.5, strokeWeight: 5, icons: T.ris ? [] : [{ icon: { path: 'M 0,-1 0,1', strokeOpacity: 1, scale: 3 }, offset: '0', repeat: '14px' }] });
  new google.maps.Marker({ map: m, position: pA, label: { text: 'A', color: '#fff' } });
  new google.maps.Marker({ map: m, position: pB, label: { text: 'B', color: '#fff' } });
  const bb = new google.maps.LatLngBounds(); pts.forEach((p) => bb.extend(p)); m.fitBounds(bb, 30);
}

/* ---------- Popup di città e posti (dai programmi del giorno) ---------- */
// chiave: 'tappa' per la città, 'tappa|id' per un posto. Il popup usa il foglio dei comandi.
function apriPopup(chiave, inTesta) {
  const [tid, id] = String(chiave).split('|'), t = tappa(tid); if (!t) return;
  let h;
  if (!id) {
    const v = postiDi(t.id, 'v');
    h = '<div class="pop" style="--citta:' + esc(t.colore) + '">' + (t.foto && t.foto.url ? '<img class="pop-foto" crossorigin="anonymous" onerror="this.hidden=true" src="' + esc(t.foto.url) + '" alt="' + esc(t.foto.soggetto || t.nome) + '">' : '') +
      '<h3>' + esc(t.nome) + '</h3><p>' + esc(t.quando) + '</p>' +
      (t.clima ? '<p class="tenue">' + (t.clima.min != null ? 'Di notte ' + t.clima.min + ' °C, di giorno ' + t.clima.max + ' °C. ' : '') + esc(t.clima.nota || '') + '</p>' : '') +
      (v.length ? '<h4>Da vedere</h4><ul class="pop-lista">' + v.map((x) => '<li><a href="' + esc(hrefPosto(t.id, x.id)) + '" data-pop="' + esc(t.id + '|' + x.id) + '">' + esc(x.n) + '</a>' + (x.dur ? ' <span class="tenue">circa ' + fmtMin(x.dur) + '</span>' : '') + '</li>').join('') + '</ul>' : '') +
      ((t.consigli || []).length ? '<h4>Consigli</h4><ul class="pop-lista">' + t.consigli.slice(0, 4).map((c) => '<li>' + esc(c) + '</li>').join('') + '</ul>' : '') +
      (t.w ? '<p>' + linkWiki(t.w) + '</p>' : '') + '</div>';
  } else {
    const p = postoDa(t.id, id); if (!p) return;
    const tipo = p.tipo || (id.indexOf('-v-') >= 0 ? 'v' : 'm');
    h = '<div class="pop" style="--citta:' + esc(t.colore) + '"><h3>' + esc(p.n) + '</h3><p class="tenue">' + (tipo === 'v' ? 'Da vedere' : tipo === 'd' ? 'Per dormire' : 'Per mangiare') + ' a <a href="#tappa/' + esc(t.id) + '" data-pop="' + esc(t.id) + '">' + esc(t.nome) + '</a></p>' +
      (tipo === 'v' ? (p.d ? '<p>' + esc(p.d) + '</p>' : '') + corpoLuogo(t, p) : '<ul class="locali">' + htmlPostoScheda(p).replace(/<p class="comandi">[\s\S]*?<\/p>/, '') + '</ul>') + '</div>';
  }
  if (inTesta) h = h.replace('</h3>', '</h3>' + inTesta);
  const dove = id ? hrefPosto(t.id, id) : '#tappa/' + t.id;
  agFoglio(h + '<div class="fila" style="margin-top:12px"><a class="btn chiaro" href="' + esc(dove) + '" data-esci="1">Apri nella pagina della tappa</a><button class="btn chiaro" data-az="agChiudi" data-forza="1">Chiudi</button></div>');
  AG.sel = null; const F = $('#agFoglio'); if (F) F.scrollTop = 0;
  caricaDatiGoogle();
}
// Dentro il popup i link a città e posti aprono un altro popup; gli altri link (piatti, pagina della tappa) chiudono il popup e vanno lì.
document.addEventListener('click', (e) => {
  const a = e.target.closest && e.target.closest('#agFoglio a[href^="#"], #agenda .ag-citta-t a[data-pop], .voli a[data-pop], .opzione a[data-pop]'); if (!a) return;
  const pop = a.dataset.pop || (() => { const m = /^#tappa\/([^/]+)\/p-(.+)$/.exec(a.getAttribute('href')); return m && !a.dataset.esci ? m[1] + '|' + m[2] : null; })();
  if (pop) { e.preventDefault(); apriPopup(pop); return; }
  agChiudi(true);
});

/* ---------- Foglio dei comandi ---------- */
let AG_APERTO = 0, AG_RITORNO = null;
function agFoglio(html) {
  let F = $('#agFoglio'), V = $('#agVelo');
  if (!F) { F = document.createElement('section'); F.id = 'agFoglio'; F.className = 'ag-foglio'; F.setAttribute('aria-live', 'polite'); document.body.appendChild(F); V = document.createElement('div'); V.id = 'agVelo'; V.className = 'ag-velo'; V.dataset.az = 'agChiudi'; document.body.appendChild(V); }
  F.innerHTML = html; F.classList.add('su'); V.classList.add('su'); AG_APERTO = Date.now();
}
function agChiudi(forza) {
  TRATTO = null;
  if (!forza && Date.now() - AG_APERTO < 450) return;
  const F = $('#agFoglio'), V = $('#agVelo'); if (F) F.classList.remove('su'); if (V) V.classList.remove('su'); AG.sel = null; if (!AG_RITORNO) AG.ins = null; disegnaAgenda();
}
const btnPosto = (az, p, on, dist, extra) => '<button class="btn chiaro' + (on ? ' on' : '') + '" data-az="' + az + '" data-t="' + esc(p.tappa) + '" data-i="' + esc(p.id) + '"' + (extra || '') + '>' + esc(p.n) + (dist != null && dist < 50 ? ' <span class="tenue">' + fmtDist(dist) + '</span>' : '') + '</button>';
function agApri(id) {
  const g = agGiorno(), d = agDati(g), it = d.b[id]; if (!it) return; AG.sel = id;
  const x = (AG.calc ? AG.calc.out : []).find((o) => o.k === id) || { t: 0 }, p = it.rif && postoSosta(it.rif), t = tappa(it.tappa);
  let h = '<h3>' + esc(it.n) + '</h3><p>' + (it.t === 'notte' ? esc(t ? t.nome : '') : (t ? esc(t.nome) + ' · ' : '') + hhmm(arrot(x.t)) + (it.dur ? '–' + hhmm(arrot(x.t + it.dur)) : '') + (it.lock ? (it.perche ? ' · fissato per ' + (it.perche === 'alba' ? 'l\'alba' : 'il tramonto') : ' · fissato') : '')) + (it.mod && it.mod.n ? ' · ultima modifica di ' + esc(it.mod.u === io().id ? 'te' : it.mod.n) : '') + '</p>';
  if (it.nota) h += '<p class="tenue">' + esc(it.nota) + '</p>';
  if (it.t === 'partenza') h += '<div class="fila"><button class="btn chiaro" data-az="agOra" data-v="-15">−15 min</button><span class="ag-durata">' + hhmm(it.ora) + '</span><button class="btn chiaro" data-az="agOra" data-v="15">+15 min</button></div><p>Cambiando la partenza si ricalcola tutta la giornata.</p>';
  else if (it.t === 'notte') {
    const alb = postiDi(it.tappa, 'd');
    h += '<p>Dove si dorme</p><div class="fila">' + alb.map((a) => btnPosto('agDove', a, it.rif && it.rif.id === a.id)).join('') + (PLACES_KEY ? '<button class="btn chiaro" data-az="agGoogle" data-tappa="' + esc(it.tappa) + '" data-tipo="d" data-blocco="' + esc(it.id) + '" aria-label="Aggiungi un posto da Google Maps">' + ICO.piu + 'Da Google Maps</button>' : '') + '</div>' + (alb.length ? '' : '<p>Per ' + esc(t.nome) + ' non c\'è ancora nessun posto per dormire: cercalo su Google Maps.</p>');
    h += '<p><a class="link" href="#tappa/' + esc(it.tappa) + '">Apri la tappa</a></p>';
  } else {
    h += '<div class="fila"><button class="btn chiaro" data-az="agDur" data-v="-15" aria-label="15 minuti in meno">−15</button><span class="ag-durata">' + fmtMin(it.dur) + '</span><button class="btn chiaro" data-az="agDur" data-v="15" aria-label="15 minuti in più">+15</button></div>';
    h += '<div class="fila"><button class="btn chiaro" data-az="agLock">' + (it.lock ? 'Sblocca l\'orario' : 'Fissa alle ' + hhmm(arrot(x.t))) + '</button>' + (it.nonPrima && !it.lock ? '<button class="btn chiaro" data-az="agLibera">Non aspettare le ' + hhmm(it.nonPrima) + '</button>' : '') + '<button class="btn chiaro" data-az="agSposta" data-v="-1">Prima</button><button class="btn chiaro" data-az="agSposta" data-v="1">Dopo</button><button class="btn chiaro" data-az="agTogli">Togli</button></div>';
    if (it.t === 'pasto' || it.t === 'pausa') {
      const ref = it.c || [t.lat, t.lon], vic = postiDi(it.tappa, 'm').map((l) => ({ l, k: coordPosto(l) ? distanzaKm(coordPosto(l), ref) : null })).sort((a, b) => (a.k == null ? 99 : a.k) - (b.k == null ? 99 : b.k)).slice(0, 10);
      const vis = it.t === 'pausa' ? postiDi(it.tappa, 'v') : [];
      if (vis.length) h += '<p>Da visitare, a ' + esc(t.nome) + '</p><div class="fila">' + vis.map((v) => btnPosto('agDove', v, it.rif && it.rif.id === v.id)).join('') + (PLACES_KEY ? '<button class="btn chiaro" data-az="agGoogle" data-tappa="' + esc(it.tappa) + '" data-tipo="v" data-blocco="' + esc(it.id) + '" aria-label="Aggiungi un luogo da Google Maps">' + ICO.piu + 'Da Google Maps</button>' : '') + '</div>';
      h += '<p>' + (vis.length ? 'Per mangiare' : 'Dove') + ', a ' + esc(t.nome) + '</p><div class="fila">' + vic.map((v) => btnPosto('agDove', v.l, it.rif && it.rif.id === v.l.id, v.k)).join('') + (PLACES_KEY ? '<button class="btn chiaro" data-az="agGoogle" data-tappa="' + esc(it.tappa) + '" data-tipo="m" data-blocco="' + esc(it.id) + '" aria-label="Aggiungi un posto da Google Maps">' + ICO.piu + 'Da Google Maps</button>' : '') + '</div>' + (vic.length ? '' : '<p>A ' + esc(t.nome) + ' non ci sono ancora posti per mangiare: cercalo su Google Maps.</p>');
      if (g.tappe.length > 1) h += '<p>In un\'altra città</p><div class="fila">' + g.tappe.filter((x) => x !== it.tappa).map((x) => '<button class="btn chiaro" data-az="agCitta" data-t="' + esc(x) + '">' + esc(tappa(x).nome) + '</button>').join('') + '</div>';
    }
    if (it.t === 'visita' && p) {
      const qt = (p.x || []).find((r) => /^quanto/i.test(r[0])), st = p.dur || 60;
      h += '<div class="ag-tempo"><b>Tempo di visita stimato: circa ' + fmtMin(st) + '</b>' + (qt ? '<p>Consigliato: ' + esc(qt[1]) + '</p>' : '') + (it.dur !== st ? '<button class="btn chiaro" data-az="agDurStima" data-v="' + st + '">Usa ' + fmtMin(st) + '</button>' : '') + '</div>';
    }
    if (p && p.ideale) { const al = it.alba ? sole(g.data, t.lat, t.lon, true) : '', tr = it.tram ? sole(g.data, t.lat, t.lon, false) : ''; h += '<div class="ag-ideale"><b>' + (it.alba ? 'Da vedere all\'alba, verso le ' + esc(al) : 'Da vedere al tramonto, verso le ' + esc(tr)) + '</b><p>' + esc(p.ideale) + '</p></div>'; }
    if (p) h += '<p><a class="link" href="' + esc(hrefPosto(p.tappa, p.id)) + '">Apri la scheda</a> · <a class="link" href="' + esc(urlMappa(p.q || p.n + ', India', p.pid)) + '" target="_blank" rel="noopener">Google Maps</a></p>';
  }
  agFoglio(h + '<div class="fila"><button class="btn" data-az="agChiudi" data-forza="1">Fatto</button></div>');
  disegnaAgenda();
}
// Dove va un blocco nuovo: nello spazio vuoto toccato (prima del blocco che lo segue), altrimenti in fondo alla città prima della cena.
function posInserimento(d, tid) {
  const fila = filaCitta(d, tid), ins = AG.ins && AG.ins.tappa === tid ? AG.ins : null;
  let i;
  if (ins && ins.prima === 'notte') i = fila.length;
  else if (ins) { i = fila.findIndex((x) => x.id === ins.prima); if (i < 0) i = fila.length; }
  else { const cena = fila.find((x) => x.id === 'cena'); i = cena ? fila.indexOf(cena) : fila.length; }
  return posTra(fila[i - 1] ? fila[i - 1].pos : null, fila[i] ? fila[i].pos : null);
}
function agMenuAggiungi(tid) {
  const g = agGiorno(), d = agDati(g), t = tappa(tid), gia = new Set(Object.values(d.b).map((x) => x.rif && x.rif.id).filter(Boolean));
  const luoghi = vedereDi(tid).filter((p) => !gia.has(p.id)), mangiare = postiDi(tid, 'm'), dorme = tid === g.tappe[g.tappe.length - 1] && dormeQui(g);
  const piu = (tipo) => PLACES_KEY ? '<button class="btn chiaro" data-az="agGoogle" data-tappa="' + esc(tid) + '" data-tipo="' + tipo + '" aria-label="Cerca su Google Maps">' + ICO.piu + 'Da Google Maps</button>' : '';
  AG.sel = null;
  agFoglio('<h3>Aggiungi a ' + esc(t.nome) + '</h3><p>' + (AG.ins ? 'Va nello spazio libero che hai toccato.' : 'Va in fondo alla città, prima della cena: poi trascinalo dove vuoi.') + '</p>' +
    '<p>Da visitare</p><div class="fila">' + luoghi.map((p) => '<button class="btn chiaro" data-az="agAgg" data-tappa="' + esc(tid) + '" data-t="' + esc(p.tappa) + '" data-v="' + esc(p.id) + '">' + esc(p.n) + ' <span class="tenue">' + fmtMin(p.dur || 60) + '</span></button>').join('') + piu('v') + '</div>' +
    '<p>Per mangiare</p><div class="fila">' + mangiare.map((p) => btnPosto('agAgg', p, false, null, ' data-tappa="' + esc(tid) + '" data-v="m"')).join('') + piu('m') + '</div>' +
    (dorme ? '<p>Per dormire: scegli l\'albergo toccando il blocco "Notte", oppure</p><div class="fila">' + piu('d') + '</div>' : '') +
    '<p>Pause</p><div class="fila">' + [['chai', 'Chai, 20 min'], ['bagno', 'Sosta tecnica, 15 min'], ['riposo', 'Riposo, 30 min'], ['pasto', 'Pasto, 45 min']].map(([k, n]) => '<button class="btn chiaro" data-az="agAgg" data-tappa="' + esc(tid) + '" data-v="' + k + '">' + n + '</button>').join('') + '</div>' +
    '<div class="fila"><button class="btn" data-az="agChiudi" data-forza="1">Chiudi</button></div>');
}
function azioneAgenda(az, el) {
  if (!az.startsWith('ag')) return false;
  if (az === 'agTrOra') { if (TRATTO) { TRATTO.ora = Math.max(0, Math.min(23 * 60 + 45, TRATTO.ora + Number(el.dataset.v))); calcolaTratto(); disegnaTratto(); } return true; }
  if (!AG.edit && ['agAggiungi', 'agAnnulla'].indexOf(az) >= 0) return true;
  if (az === 'agModifica') {
    const g0 = agGiorno(); if (!g0) return true;
    const pr = progDi(g0), mio = pr && pr.autore && pr.autore.id === io().id;
    if (mio) { AG.edit = !AG.edit; disegna(); if (AG.edit) toast('Modifiche attive: trascina, tocca i blocchi, aggiungi con +.'); return true; }
    if (!chiediAccount('modificare il programma')) return true;
    AG.edit = true; agScrivi(g0, {}); return true; // sul programma originale (o di un altro) si modifica una copia
  }
  if (az === 'agVista') { const g0 = agGiorno(); if (g0) { vediProg(g0.data, el.dataset.v); disegna(); } return true; }
  if (az === 'agCiSto') {
    const g0 = agGiorno(); if (!g0 || !ciStoAttivo() || !chiediAccount('dire "Ci sto"')) return true;
    const v = vistaDi(g0), me = io().id, gia = ciSto(g0.data)[me] === v;
    grScrivi({ ['cisto/' + g0.data + '/' + me]: gia ? null : v }, true); disegna(); return true;
  }
  if (az === 'agFoto') { // fascia di luce nella colonna delle foto
    const SP = { alba: 'Luce morbida e colori caldi prima e subito dopo il sorgere del sole.', oro: 'Sole basso: luce calda e radente, ombre lunghe.', blu: 'Dopo il tramonto il cielo diventa blu intenso: bello con le luci accese.' };
    const tipo = ['alba', 'oro', 'blu'].find((c) => el.classList.contains(c));
    agFoglio('<h3>' + esc(el.title) + '</h3><p>' + SP[tipo] + '</p><p class="tenue">Calcolata per la città di partenza la mattina e per quella d\'arrivo la sera.</p><div class="fila" style="margin-top:12px"><button class="btn chiaro" data-az="agChiudi" data-forza="1">Chiudi</button></div>');
    return true;
  }
  if (az === 'agInfo') { // istruzioni dei programmi, nel foglio dal basso
    agFoglio('<h3>Come funzionano i programmi</h3><ul class="info-lista">' +
      '<li><b>Guardare:</b> tocca un blocco per vederne le informazioni; tocca un tratto in pulmino per la mappa e i tempi di Google. Scorri a destra o a sinistra per cambiare giorno.</li>' +
      (!superadmin() ? '<li><b>Programmi:</b> quello del coordinatore e, se ci sono, le versioni preparate dall\'organizzatore. Si guardano soltanto.</li>' : '<li><b>Il programma del coordinatore</b> non si cambia: "Modifica una copia del programma" ne crea una tua, che vedi solo tu finché non la rendi pubblica.</li>' +
      '<li><b>I tuoi programmi:</b> "Modifica" per cambiarli, "Fine modifiche" per tornare in sola lettura; puoi rinominarli, renderli pubblici o privati, eliminarli.</li>' +
      '<li><b>In modifica:</b> tieni premuto un blocco e trascinalo a un altro orario (scatti di 15 minuti); tira la barretta in basso per la durata; toccalo per le altre scelte (durata, orario fisso, dove, togli).</li>' +
      '<li><b>Aggiungere:</b> con + accanto a una città aggiungi visite, posti per mangiare e pause, anche da Google Maps; tocca uno spazio libero per aggiungere proprio lì. Tira giù la maniglia in fondo a una città per darle più tempo.</li>') +
      (ciStoAttivo() ? '<li><b>Ci sto:</b> sui programmi pubblici e su quello del coordinatore dici a quale partecipi, uno al giorno.</li>' : '') +
      '<li><b>Luci per le foto:</b> la colonna a destra mostra alba, ora d\'oro e ora blu; tocca una fascia per gli orari.</li>' +
      '<li><b>Avvisi:</b> in rosso sopra l\'agenda gli orari che non tornano (luoghi chiusi, buio, troppe ore di pulmino).</li>' +
      '</ul><div class="fila" style="margin-top:12px"><button class="btn chiaro" data-az="agChiudi" data-forza="1">Chiudi</button></div>');
    return true;
  }
  if (az === 'agLuogo') { // dal foglio in sola lettura: si passa in modifica (o in una copia) e si riapre il blocco con le scelte del luogo
    const g0 = agGiorno(); if (!g0) return true;
    if (progMio(g0)) { AG.edit = true; agChiudi(true); disegna(); setTimeout(() => agApri(el.dataset.id), 60); return true; }
    if (!chiediAccount('scegliere il luogo')) return true;
    AG.sel = el.dataset.id; AG.edit = true; agScrivi(g0, {}); return true;
  }
  if (az === 'agCopia') { const g0 = agGiorno(); if (!g0 || !chiediAccount('fare una tua copia')) return true; agScrivi(g0, {}); return true; }
  if (az === 'agRinomina') {
    const g0 = agGiorno(), pr = g0 && progDi(g0); if (!pr) return true;
    agFoglio('<h3>Nome del programma</h3><label>Nome<input id="fNomeProg" maxlength="60" value="' + esc(pr.nome || '') + '"></label><div class="fila" style="margin-top:12px"><button class="btn" data-az="agRinominaSi">Salva</button><button class="btn chiaro" data-az="agChiudi" data-forza="1">Annulla</button></div>');
    setTimeout(() => { const i = $('#fNomeProg'); if (i) i.focus(); }, 50); return true;
  }
  if (az === 'agRinominaSi') {
    const g0 = agGiorno(), pr = g0 && progDi(g0), n = (($('#fNomeProg') || {}).value || '').trim().slice(0, 60); if (!pr || !n) return true;
    const k = 'programmi/' + g0.data + '/' + pr.id + '/nome'; if (pr.k.startsWith('p:')) grScrivi({ [k]: n }, true); else privScrivi({ [k]: n });
    agChiudi(true); disegna(); return true;
  }
  if (az === 'agPubblica' || az === 'agPrivato') {
    const g0 = agGiorno(), pr = g0 && progDi(g0); if (!pr || !chiediAccount('rendere pubblico un programma')) return true;
    const dati = Object.assign({}, pr); ['id', 'k'].forEach((x) => delete dati[x]); dati.ts = Date.now();
    const k = 'programmi/' + g0.data + '/' + pr.id;
    if (az === 'agPubblica') { grScrivi({ [k]: dati }, true); privScrivi({ [k]: null }); vediProg(g0.data, 'p:' + pr.id); toast(ciStoAttivo() ? 'Ora lo vedono tutti: possono dire "Ci sto".' : 'Ora lo vedono tutti.'); }
    else { privScrivi({ [k]: dati }); grScrivi({ [k]: null }, true); vediProg(g0.data, 'm:' + pr.id); toast('Ora lo vedi solo tu.'); }
    disegna(); return true;
  }
  if (az === 'agElimina') {
    const g0 = agGiorno(), pr = g0 && progDi(g0); if (!pr) return true;
    chiediConferma('Eliminare «' + pr.nome + '»?', 'Il programma del coordinatore resta com\'è.', 'Elimina', () => {
      const k = 'programmi/' + g0.data + '/' + pr.id; if (pr.k.startsWith('p:')) grScrivi({ [k]: null }, true); else privScrivi({ [k]: null });
      vediProg(g0.data, 'coord'); disegna();
    });
    return true;
  }
  if (az === 'agConfSi') { const fn = CONFERMA; CONFERMA = null; agChiudi(true); if (fn) fn(); return true; }
  if (az === 'agChiudi' && !agGiorno()) { agChiudi(!!el.dataset.forza); return true; }
  const g = agGiorno(); if (!g) return true;
  if (az === 'agChiudi') { agChiudi(!!el.dataset.forza); return true; }
  if (az === 'agAggiungi') { AG.ins = el.dataset.prima ? { tappa: el.dataset.tappa, prima: el.dataset.prima } : null; agMenuAggiungi(el.dataset.tappa || g.tappe[g.tappe.length - 1]); return true; }
  if (az === 'agAnnulla') { agAnnulla(); return true; }
  if (az === 'agGoogle') {
    // Si cerca il posto con la ricerca di Google della pagina della tappa; salvato, entra nel programma e si torna qui.
    const tid = el.dataset.tappa, tipo = el.dataset.tipo;
    AG_RITORNO = { data: g.data, tappa: tid, tipo, blocco: el.dataset.blocco || '', ins: AG.ins };
    AGG = { tappa: tid, tipo, tipo0: tipo, fase: 'cerca' }; sessioneCerca = '';
    salvaSchedaTappa(tid, { v: 'vedere', m: 'mangiare', d: 'dormire' }[tipo]);
    agChiudi(true); location.hash = '#tappa/' + tid;
    setTimeout(() => { const i = $('#fCerca'); if (i) { i.focus(); i.scrollIntoView({ block: 'center' }); } toast('Cerca il posto: quando lo salvi entra nel programma del ' + fmtBreve.format(dataDa(g.data)) + '.'); }, 400);
    return true;
  }
  if (az === 'agRipristina') { chiediConferma('Tornare al programma proposto per questo giorno?', 'Le modifiche del gruppo su questo giorno si perdono.', 'Torna al programma proposto', () => { azzeraAgenda(g.data); disegna(); }); return true; }
  const d = agDati(g);
  if (az === 'agAgg') {
    const tid = el.dataset.tappa, fila = filaCitta(d, tid), ult = fila[fila.length - 1], cena = fila.find((x) => x.id === 'cena');
    const id = 'u' + nuovoId(), v = el.dataset.v; let it;
    if (v === 'm' && el.dataset.i) { const p = postoDa(el.dataset.t, el.dataset.i); if (!p) return true; it = { id, t: 'pasto', n: p.n, tappa: tid, rif: { tappa: p.tappa, id: p.id }, c: coordPosto(p), dur: 60 }; }
    else if (el.dataset.t) { const p = postoDa(el.dataset.t, v); if (!p) return true; it = bloccoVisita(p); it.id = id; it.tappa = tid; }
    else it = { id, tappa: tid, c: null, t: v === 'pasto' ? 'pasto' : 'pausa', n: { chai: 'Chai', bagno: 'Sosta tecnica', riposo: 'Riposo', pasto: 'Pasto' }[v], dur: { chai: 20, bagno: 15, riposo: 30, pasto: 45 }[v] };
    it.pos = posInserimento(d, tid);
    if (!it.c) delete it.c;
    agScrivi(g, { ['b/' + id]: it }); agChiudi(true); toast(it.n + ': aggiunto a ' + tappa(tid).nome + '.'); return true;
  }
  const it = d.b[AG.sel]; if (!it) { agChiudi(true); return true; }
  const k = 'b/' + it.id + '/';
  if (az === 'agOra') { agScrivi(g, { [k + 'ora']: it.ora + +el.dataset.v }); agApri(it.id); return true; }
  if (az === 'agLibera') { agScrivi(g, { [k + 'nonPrima']: null }); agApri(it.id); return true; }
  if (az === 'agDurStima') { agScrivi(g, { [k + 'dur']: +el.dataset.v }); agApri(it.id); return true; }
  if (az === 'agDur') { agScrivi(g, { [k + 'dur']: Math.max(15, it.dur + +el.dataset.v) }); agApri(it.id); return true; }
  if (az === 'agLock') { const x = AG.calc.out.find((o) => o.k === it.id); agScrivi(g, it.lock ? { [k + 'lock']: null, [k + 'ora']: null } : { [k + 'lock']: true, [k + 'ora']: arrot(x.t) }); agApri(it.id); return true; }
  if (az === 'agDove') {
    const p = postoDa(el.dataset.t, el.dataset.i); if (!p) return true;
    agScrivi(g, patchLuogo(it, p)); agApri(it.id); return true;
  }
  if (az === 'agCitta') { const tid = el.dataset.t, f = filaCitta(d, tid), cena = f.find((x) => x.id === 'cena'), i = cena ? f.indexOf(cena) : f.length; agScrivi(g, { [k + 'tappa']: tid, [k + 'c']: null, [k + 'rif']: null, [k + 'pos']: posTra(f[i - 1] ? f[i - 1].pos : null, cena ? cena.pos : null) }); toast(it.n + ': ora a ' + tappa(tid).nome + '.'); agApri(it.id); return true; }
  if (az === 'agSposta') {
    const fila = filaCitta(d, it.tappa), i = fila.indexOf(it), j = i + +el.dataset.v;
    if (j < 0 || j >= fila.length) { toast(+el.dataset.v < 0 ? 'È già il primo di ' + tappa(it.tappa).nome + '.' : 'È già l\'ultimo di ' + tappa(it.tappa).nome + '.'); return true; }
    const vic = fila[j], oltre = fila[j + +el.dataset.v];
    agScrivi(g, { [k + 'pos']: +el.dataset.v < 0 ? posTra(oltre ? oltre.pos : null, vic.pos) : posTra(vic.pos, oltre ? oltre.pos : null) });
    agApri(it.id); return true;
  }
  if (az === 'agTogli') { agScrivi(g, { ['b/' + it.id]: null }); agChiudi(true); return true; }
  return true;
}
function toast(t) {
  let el = $('#toast'); if (!el) { el = document.createElement('div'); el.id = 'toast'; el.className = 'toast'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
  el.textContent = t; el.classList.add('su'); clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove('su'), 3200);
}
function centraStriscia() { const q = $('.striscia .qui'); if (q) q.scrollIntoView({ inline: 'center', block: 'nearest' }); }
// Pagine vecchie in cache: la scheda "Itinerari" la crea lo script.
// Icone in alto: tema (automatico, chiaro, scuro) e consigli per il viaggio. Le pagine vecchie in cache non le hanno: le crea lo script.
const ICO_TEMA = {
  sistema: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 010 16z" fill="currentColor"/></svg>',
  chiaro: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6"/></svg>',
  scuro: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.5A8 8 0 019.5 4a8 8 0 1010.5 10.5z"/></svg>'
};
const NOME_TEMA = { sistema: 'automatico, come il sistema', chiaro: 'chiaro', scuro: 'scuro' };
function aggiornaIconaTema() {
  const t = LS.get('rj.tema', 'sistema');
  document.querySelectorAll('#switchTema button').forEach((b) => { const on = b.dataset.v === t; b.classList.toggle('on', on); b.setAttribute('aria-checked', on); });
}
function aggiungiIconeTesta() {
  const top = document.querySelector('header.top'), ing = top && top.querySelector('a.ing[href="#impostazioni"]'); if (!top || !ing) return;
  // Interruttore a tre posizioni: automatico, chiaro, scuro (le pagine vecchie avevano un pulsante solo: si sostituisce).
  const vecchio = $('#btnTema'); if (vecchio) vecchio.remove();
  let sw = $('#switchTema');
  if (!sw) { sw = document.createElement('div'); sw.id = 'switchTema'; sw.className = 'switch-tema'; top.insertBefore(sw, top.querySelector('a.ing[href="#consigli"]') || ing); }
  sw.setAttribute('role', 'radiogroup'); sw.setAttribute('aria-label', 'Tema');
  sw.innerHTML = ['sistema', 'chiaro', 'scuro'].map((k) => '<button role="radio" data-v="' + k + '" aria-label="Tema ' + NOME_TEMA[k] + '">' + ICO_TEMA[k] + '</button>').join('');
  sw.addEventListener('click', (e) => { const b = e.target.closest('button[data-v]'); if (!b) return; LS.set('rj.tema', b.dataset.v); applicaTema(); aggiornaIconaTema(); });
  if (!top.querySelector('a[href="#consigli"]')) { const a = document.createElement('a'); a.className = 'ing'; a.href = '#consigli'; a.setAttribute('aria-label', 'Consigli e numeri utili'); a.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3.5"/><path d="M5.6 5.6l3.9 3.9M14.5 14.5l3.9 3.9M18.4 5.6l-3.9 3.9M9.5 14.5l-3.9 3.9"/></svg>'; top.insertBefore(a, ing); }
  aggiornaIconaTema();
}
function aggiungiSchedaItinerari() {
  const nav = document.querySelector('.tab'); if (!nav || nav.querySelector('[data-tab="itinerari"]')) return;
  const a = document.createElement('a'); a.href = '#itinerari'; a.dataset.tab = 'itinerari';
  a.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M15.5 8.5l-2 5-5 2 2-5z"/></svg>Programmi';
  const dopo = nav.querySelector('[data-tab="tappe"]'); nav.insertBefore(a, dopo ? dopo.nextSibling : null);
}

/* ---------- Editor della proposta: luoghi su mappa, ordine a mano o calcolato ---------- */
// Chiavi: "p|tappa|id" posto della tappa, "g|place_id|nome" posto di Google rimasto fuori dalle tappe.
function chiaveSosta(s) { s = normSosta(s); return s.id ? 'p|' + s.tappa + '|' + s.id : 'g|' + s.pid + '|' + String(s.t).replace(/\|/g, ' '); }
function sostaDaChiave(k) {
  const [tipo, a, b] = k.split('|');
  if (tipo === 'g') return { t: b, pid: a };
  const p = postoDa(a, b); return { tappa: a, id: b, t: p ? p.n : b };
}
function nuovaBozza(chiave, data, srcId) {
  const src = srcId ? percorsiDelGiorno(data).find((p) => p.id === srcId) : null;
  const mia = src && src.proposta && ((src.autore && src.autore.id === io().id) || superadmin());
  const sel = src ? (src.soste || []).map(normSosta).filter((s) => s.pid || postoSosta(s)).map(chiaveSosta) : [];
  return { chiave, data, editId: mia ? src.id : '', autore: mia ? src.autore : null, titolo: src ? (mia ? src.titolo : src.titolo + ' (variante)') : '', sotto: src ? src.sotto || '' : '', sel, modo: src && src.modo === 'auto' ? 'auto' : 'mano', partenza: sel[0] || '', msgOrdine: '', cercaTipo: 'v' };
}
function candidatiBozza(b) {
  const g = CONT.giorni.find((x) => x.data === b.data), out = [];
  g.tappe.forEach((tid) => postiDi(tid).forEach((p) => out.push({ k: 'p|' + tid + '|' + p.id, t: p.n, pid: p.pid || '', c: coordPosto(p), gruppo: tid, tipo: p.tipo })));
  b.sel.filter((k) => k[0] === 'g').forEach((k) => { const s = sostaDaChiave(k), x = gp('p:' + s.pid); out.push({ k, t: s.t, pid: s.pid, c: x && x.c ? x.c : null, gruppo: '', tipo: 'v' }); });
  return out;
}
// Raggruppa posti con coordinate in zone: due posti entro 1 km in linea d'aria stanno nella stessa zona (a catena).
// Prima le zone con più posti; i posti senza coordinate restano da soli in fondo.
function zone(l) {
  const conC = l.filter((x) => x.c), senza = l.filter((x) => !x.c), gruppi = [];
  conC.forEach((x) => {
    const vicini = gruppi.filter((g) => g.some((y) => distanzaKm(x.c, y.c) <= 1));
    if (!vicini.length) { gruppi.push([x]); return; }
    const unito = [x]; vicini.forEach((g) => { unito.push(...g); gruppi.splice(gruppi.indexOf(g), 1); }); gruppi.push(unito);
  });
  gruppi.sort((a, b) => b.length - a.length);
  const soli = gruppi.filter((g) => g.length === 1).map((g) => g[0]).concat(senza);
  return gruppi.filter((g) => g.length > 1).concat(soli.length ? [soli] : []).map((g) => g.length > 1 && soli.indexOf(g[0]) >= 0 ? Object.assign(g, { soli: true }) : g);
}
function vistaProponi(arg) {
  const [data, srcId] = arg.split('/'); const g = CONT.giorni.find((x) => x.data === data);
  if (!g || !g.tappe.length) return vistaViaggio();
  if (!BOZZA || BOZZA.chiave !== arg) BOZZA = nuovaBozza(arg, data, srcId);
  const b = BOZZA, t0 = tappa(g.tappe[0]), cand = candidatiBozza(b);
  let h = '<div' + stileCitta(t0) + '><p class="tenue intro-giorno">' + esc(fmtLungo.format(dataDa(data))) + ': ' + esc(g.titolo) + '. Il programma lo vedono e lo votano tutti i compagni del gruppo.</p>' + htmlNome();
  h += '<div class="pannello pieno editor"><label>Titolo<input data-b="titolo" maxlength="60" value="' + esc(b.titolo) + '" placeholder="Es. Mattina al forte, sera sul lago"></label>';
  h += '<label>In due parole<textarea data-b="sotto" rows="2" maxlength="200">' + esc(b.sotto) + '</textarea></label>';
  h += '<h3 class="ed-sez">Soste</h3><p class="tenue">' + (usaMappa() ? 'Tocca i posti sulla mappa o nell\'elenco, nell\'ordine in cui vuoi andarci.' : 'Tocca i posti nell\'ordine in cui vuoi andarci.') + '</p>';
  if (usaMappa()) h += '<div id="mappaPosto" class="mappa-ed"></div><p class="legenda tenue"><span class="pt v"></span>da visitare <span class="pt m"></span>per mangiare <span class="pt d"></span>per dormire</p>';
  const bottone = (x) => { const n = b.sel.indexOf(x.k) + 1; return '<li><button class="luogo t-' + x.tipo + (n ? ' on' : '') + '" data-az="selLuogo" data-k="' + esc(x.k) + '" aria-pressed="' + !!n + '"><span class="num">' + (n || '') + '</span>' + esc(x.t) + '</button></li>'; };
  g.tappe.forEach((tid) => {
    const t = tappa(tid); if (!t) return;
    ['v', 'm', 'd'].forEach((tipo) => {
      const l = cand.filter((x) => x.gruppo === tid && x.tipo === tipo);
      if (!l.length) return;
      h += '<p class="ed-tappa">' + (g.tappe.length > 1 ? esc(t.nome) + ': ' + TIPI_POSTO[tipo].toLowerCase() : TIPI_POSTO[tipo]) + '</p>';
      if (tipo !== 'v') { h += '<ul class="scegli-luoghi">' + l.map(bottone).join('') + '</ul>'; return; }
      // Luoghi da visitare raggruppati in zone: entro 1 km l'uno dall'altro si gira a piedi.
      zone(l).forEach((z) => { const zn = z.length > 1 && !z.soli; h += (zn ? '<p class="zona-ed">' + ICO.piedi + 'Vicini tra loro, a piedi</p>' : (z.soli && h.indexOf('zona-ed') >= 0 ? '<p class="zona-ed altri">Altri luoghi</p>' : '')) + '<ul class="scegli-luoghi' + (zn ? ' in-zona' : '') + '">' + z.map(bottone).join('') + '</ul>'; });
    });
  });
  const ex = cand.filter((x) => !x.gruppo);
  if (ex.length) h += '<p class="ed-tappa">Altri posti</p><ul class="scegli-luoghi">' + ex.map(bottone).join('') + '</ul>';
  if (PLACES_KEY) h += '<div class="cerca-posto"><p class="ed-tappa">Aggiungi da Google Maps</p><div class="scelta-completo" role="radiogroup" aria-label="Che cosa cerchi">' + Object.keys(TIPI_POSTO).map((k) => '<label class="pill piccola-pill' + (b.cercaTipo === k ? ' on' : '') + '"><input type="radio" name="cercaTipo" data-b="cercaTipo" value="' + k + '"' + (b.cercaTipo === k ? ' checked' : '') + '>' + TIPI_POSTO[k] + '</label>').join('') + '</div>' +
    (g.tappe.length > 1 ? '<label>Dove<select data-b="cercaTappa">' + g.tappe.map((x) => '<option value="' + esc(x) + '"' + ((b.cercaTappa || g.tappe[0]) === x ? ' selected' : '') + '>' + esc(tappa(x).nome) + '</option>').join('') + '</select></label>' : '') +
    '<input id="fCerca" type="search" maxlength="80" placeholder="Cerca su Google Maps" autocomplete="off" aria-label="Cerca un posto su Google Maps"><ul id="suggerimenti" class="suggerimenti"></ul>' + htmlRicercaMappa() + '<p class="tenue piccola">Il posto si aggiunge anche alla pagina della tappa, per tutti, con descrizione e foto da Wikipedia se ci sono.</p></div>';
  h += '<h3 class="ed-sez">Ordine</h3><div class="scelta-completo" role="radiogroup" aria-label="Chi decide l\'ordine">' +
    [['mano', 'Lo decido io'], ['auto', 'Lo calcola Google Maps']].map(([k, n]) => '<label class="pill' + (b.modo === k ? ' on' : '') + '"><input type="radio" name="modo" data-b="modo" value="' + k + '"' + (b.modo === k ? ' checked' : '') + '>' + n + '</label>').join('') + '</div>';
  if (b.modo === 'auto') {
    if (b.sel.indexOf(b.partenza) < 0) b.partenza = b.sel[0] || '';
    h += '<label>Si parte da<select data-b="partenza">' + b.sel.map((k) => '<option value="' + esc(k) + '"' + (k === b.partenza ? ' selected' : '') + '>' + esc(sostaDaChiave(k).t) + '</option>').join('') + '</select></label>';
    h += '<div class="azioni"><button class="btn chiaro piccolo" data-az="calcolaOrdine"' + (b.sel.length < 3 ? ' disabled' : '') + '>Calcola l\'ordine</button></div>';
  }
  if (b.msgOrdine) h += '<p class="tenue">' + esc(b.msgOrdine) + '</p>';
  if (b.sel.length) {
    const csel = b.sel.map((k) => { const x = cand.find((c) => c.k === k); return x && x.c ? x.c : null; });
    h += riassuntoTratti(csel) + '<ol class="ordine-ed">' + b.sel.map((k, i) => (i ? htmlTratto(tratto(csel[i - 1], csel[i])) : '') + '<li><span class="num">' + (i + 1) + '</span><span class="nome">' + esc(sostaDaChiave(k).t) + '</span><button class="icona" data-az="su" data-i="' + i + '" aria-label="Sposta prima"' + (i ? '' : ' disabled') + '>↑</button><button class="icona" data-az="giu" data-i="' + i + '" aria-label="Sposta dopo"' + (i < b.sel.length - 1 ? '' : ' disabled') + '>↓</button><button class="icona" data-az="selLuogo" data-k="' + esc(k) + '" aria-label="Togli">✕</button></li>').join('') + '</ol>';
    if (!usaMappa()) h += htmlSchema(b.sel.map(sostaDaChiave));
    const up = urlPercorso(b.sel.map(sostaDaChiave));
    if (up) h += '<p class="riga-mappa"><a class="mappa" href="' + esc(up) + '" target="_blank" rel="noopener">' + ICO.mappa + 'Prova il programma su Google Maps</a></p>';
  } else h += '<p class="tenue">Ancora nessuna sosta scelta.</p>';
  h += '<p class="err" id="errProp" hidden></p><div class="azioni larghe"><button class="btn" data-az="salvaProposta">' + (b.editId ? 'Salva le modifiche' : 'Proponi') + '</button><a class="btn chiaro" href="#giorno/' + esc(data) + '">Annulla</a>' + (b.editId ? '<button class="btn pericolo" data-az="ritira">Ritira</button>' : '') + '</div></div></div>';
  return { titolo: b.editId ? 'Modifica il programma' : 'Nuovo programma', html: h, indietro: '#itinerari/' + data, dopo: () => { montaMappa(cand); montaRicercaMappa(); } };
}
function bozzaDaCampo(el) {
  if (!BOZZA || !el.dataset || !el.dataset.b) return false;
  BOZZA[el.dataset.b] = el.value;
  if (el.dataset.b === 'modo') BOZZA.msgOrdine = '';
  return el.dataset.b === 'modo' || el.dataset.b === 'cercaTipo' || el.dataset.b === 'cercaTappa';
}
function selezionaLuogo(k) {
  const b = BOZZA, i = b.sel.indexOf(k);
  if (i >= 0) b.sel.splice(i, 1); else b.sel.push(k);
  b.msgOrdine = '';
}
function salvaProposta() {
  const b = BOZZA, err = $('#errProp');
  const mostra = (m) => { err.textContent = m; err.hidden = false; };
  if (!b.titolo.trim()) return mostra('Dai un titolo al programma.');
  if (!b.sel.length) return mostra('Scegli almeno una sosta.');
  if (!io().n) return mostra('Scrivi il tuo nome qui sopra: serve agli altri per sapere chi propone.');
  const id = b.editId || 'u' + nuovoId(), me = io();
  const w = { ['proposte/' + id]: { data: b.data, titolo: b.titolo.trim(), sotto: b.sotto.trim(), soste: b.sel.map(sostaDaChiave), modo: b.modo, autore: b.autore || { id: me.id, n: me.n }, t: Date.now() } };
  if (!b.editId) w['voti/' + b.data + '/' + me.id] = id;
  grScrivi(w);
  const data = b.data; BOZZA = null; location.hash = '#itinerari/' + data;
}

// Ordine calcolato: Google Routes API sulle strade (giro che torna alla partenza), altrimenti in linea d'aria sul telefono.
function ordineLocale(pt) {
  // pt[0] è la partenza; percorso aperto più corto: tutte le permutazioni fino a 8 luoghi, poi il più vicino.
  const resto = pt.slice(1), d = (a, b) => (a.c && b.c ? distanzaKm(a.c, b.c) : 0);
  if (resto.length <= 7) {
    let best = null, bestL = Infinity;
    const perm = (arr, l) => { if (!arr.length) { const tot = l.reduce((s, x, i) => s + d(i ? l[i - 1] : pt[0], x), 0); if (tot < bestL) { bestL = tot; best = l.slice(); } return; } arr.forEach((x, i) => perm(arr.slice(0, i).concat(arr.slice(i + 1)), l.concat([x]))); };
    perm(resto, []); return [pt[0]].concat(best);
  }
  const out = [pt[0]], left = resto.slice();
  while (left.length) { const u = out[out.length - 1]; left.sort((a, b) => d(u, a) - d(u, b)); out.push(left.shift()); }
  return out;
}
function puntoRoutes(p) { return p.pid ? { placeId: p.pid } : { location: { latLng: { latitude: p.c[0], longitude: p.c[1] } } }; }
async function calcolaOrdine() {
  const b = BOZZA, cand = candidatiBozza(b), byK = {}; cand.forEach((x) => { byK[x.k] = x; });
  const pt = [b.partenza].concat(b.sel.filter((k) => k !== b.partenza)).map((k) => byK[k] || Object.assign({ k }, sostaDaChiave(k)));
  if (pt.some((p) => !p.c && !p.pid)) { b.msgOrdine = 'Manca la posizione di qualche luogo: metti l\'ordine a mano.'; return; }
  if (PLACES_KEY && navigator.onLine && pt.length <= 27) {
    try {
      const r = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': PLACES_KEY, 'X-Goog-FieldMask': 'routes.optimizedIntermediateWaypointIndex' },
        body: JSON.stringify({ origin: puntoRoutes(pt[0]), destination: puntoRoutes(pt[0]), intermediates: pt.slice(1).map(puntoRoutes), travelMode: 'DRIVE', optimizeWaypointOrder: true, languageCode: 'it' })
      });
      const j = await r.json();
      const ix = r.ok && j.routes && j.routes[0] && j.routes[0].optimizedIntermediateWaypointIndex;
      if (ix && ix.length === pt.length - 1) { b.sel = [pt[0].k].concat(ix.map((i) => pt[i + 1].k)); b.msgOrdine = 'Ordine calcolato da Google Maps sulle strade, partendo da ' + pt[0].t + '.'; return; }
    } catch (e) {}
  }
  if (pt.some((p) => !p.c)) { b.msgOrdine = 'Senza rete non conosco la posizione dei posti di Google: metti l\'ordine a mano.'; return; }
  b.sel = ordineLocale(pt).map((p) => p.k);
  b.msgOrdine = 'Ordine calcolato sul telefono, in linea d\'aria' + (PLACES_KEY ? ' (Google Maps non ha risposto)' : '') + ': controllalo.';
}

// Mappa Google (Maps JavaScript API) con i luoghi del giorno. Una sola mappa per sessione, spostata tra un disegno e l'altro.
let MAPPA = null, mapsAttesa = null;
function usaMappa() { return !!(PLACES_KEY && navigator.onLine); }
function caricaMaps() {
  if (window.google && google.maps && google.maps.Map) return Promise.resolve();
  if (mapsAttesa) return mapsAttesa;
  mapsAttesa = new Promise((ok, ko) => {
    window.__mapsPronta = () => ok();
    const s = document.createElement('script');
    s.src = 'https://maps.googleapis.com/maps/api/js?key=' + encodeURIComponent(PLACES_KEY) + '&v=weekly&language=it&region=IN&loading=async&callback=__mapsPronta';
    s.onerror = () => { mapsAttesa = null; ko(new Error('Mappa non disponibile.')); };
    document.head.appendChild(s);
  });
  return mapsAttesa;
}
async function montaMappa(cand) {
  const box = $('#mappaPosto'); if (!box) return;
  try { await caricaMaps(); } catch (e) { box.innerHTML = '<p class="tenue">La mappa non si è caricata: scegli dall\'elenco.</p>'; return; }
  if (!document.body.contains(box)) return;
  if (!MAPPA) {
    const el = document.createElement('div'); el.className = 'mappa-g';
    MAPPA = { el, map: new google.maps.Map(el, { center: { lat: 26.9, lng: 75.8 }, zoom: 12, disableDefaultUI: true, zoomControl: true, gestureHandling: 'cooperative', clickableIcons: false }), segni: [], linea: null, giorno: '' };
  }
  box.appendChild(MAPPA.el);
  const b = BOZZA, m = MAPPA.map;
  // posizioni mancanti dei posti di Google
  for (const x of cand) if (!x.c && x.pid) { const p = await gpPosto(x.pid).catch(() => null); if (p && p.c) x.c = p.c; }
  MAPPA.segni.forEach((s) => s.setMap(null)); MAPPA.segni = [];
  if (MAPPA.linea) MAPPA.linea.setMap(null);
  const colore = getComputedStyle(box).getPropertyValue('--citta').trim() || '#24306b';
  const bounds = new google.maps.LatLngBounds();
  cand.filter((x) => x.c).forEach((x) => {
    const n = b.sel.indexOf(x.k) + 1, pos = { lat: x.c[0], lng: x.c[1] };
    bounds.extend(pos);
    const s = new google.maps.Marker({
      map: m, position: pos, title: x.t, zIndex: n ? 100 + n : 1,
      label: n ? { text: String(n), color: '#fff', fontWeight: '700', fontSize: '13px' } : null,
      icon: { path: google.maps.SymbolPath.CIRCLE, scale: n ? 13 : (x.tipo === 'v' ? 8 : 6), fillColor: n ? (COLORE_TIPO[x.tipo] || colore) : '#ffffff', fillOpacity: 1, strokeColor: COLORE_TIPO[x.tipo] || colore, strokeWeight: x.tipo === 'v' ? 2 : 3 }
    });
    s.addListener('click', () => { selezionaLuogo(x.k); disegna(); });
    MAPPA.segni.push(s);
  });
  const path = b.sel.map((k) => cand.find((x) => x.k === k)).filter((x) => x && x.c).map((x) => ({ lat: x.c[0], lng: x.c[1] }));
  if (path.length > 1) MAPPA.linea = new google.maps.Polyline({ map: m, path, strokeColor: colore, strokeOpacity: 0.7, strokeWeight: 3 });
  if (MAPPA.giorno !== b.chiave && !bounds.isEmpty()) { m.fitBounds(bounds, 30); MAPPA.giorno = b.chiave; }
}

function htmlImpostazioniGruppo() {
  let h = '<h2 class="sez">Gruppo di viaggio</h2><section class="pannello pieno">';
  h += '<p>Programmi, posti e alberghi del gruppo arrivano dall\'organizzatore; qui si guardano.</p>';
  if (!FIREBASE_DB) return h + '<p class="tenue" style="margin-top:14px">Il voto con i compagni non è ancora attivo.</p></section>';
  if (ACC) {
    h += '<label>Il tuo nome, come lo vedono gli altri<input id="fNome" maxlength="40" value="' + esc(io().n) + '" autocomplete="nickname"></label><div class="azioni"><button class="btn chiaro piccolo" data-az="salvaNome">Salva il nome</button></div>';
    h += '<p class="tenue" style="margin-top:12px">' + (ACC.metodo === 'nome' ? 'Entri col nome <b>' + esc(ACC.nome || io().n) + '</b> e il tuo PIN' + (LS.get('rj.pin', '') ? ': <b class="pin-vedi">' + esc(LS.get('rj.pin')) + '</b>' : '') + '.' : 'Entri come app admin' + (ACC.tel ? ', col numero ' + esc(ACC.tel) : '') + '.') + '</p>';
    if (ACC.metodo === 'nome') h += '<details class="piega"><summary>Cambia il PIN</summary><label>Nuovo PIN di 4 cifre<input id="fPwNuova" class="pin" type="text" inputmode="numeric" pattern="[0-9]*" maxlength="4" autocomplete="new-password"></label><p class="err" id="errPw" hidden></p><div class="azioni"><button class="btn chiaro piccolo" data-az="cambiaPw">Salva il PIN</button></div></details>';
    if (codiceGruppo()) {
      h += '<p style="margin-top:10px">' + (statoGr.fase === 'errore' ? '<span class="err">' + esc(statoGr.errore) + '</span>' : statoGr.ultima ? 'Aggiornato il ' + esc(fmtOra.format(new Date(statoGr.ultima))) + '.' : '') + (Object.keys(coda).length ? ' Modifiche in attesa di invio.' : '') + '</p>';
      h += '<div class="azioni"><button class="btn chiaro piccolo" data-az="grAggiorna">Aggiorna</button></div>';
    }
    if (superadmin()) h += '<div class="azioni"><a class="btn piccolo" href="#admin">Amministrazione del gruppo</a></div>';
    h += '<div class="azioni" style="margin-top:14px"><button class="btn chiaro piccolo" data-az="esciAccount">Esci</button></div>';
    if (proprietario() && !superadmin()) h += '<p class="tenue" style="margin-top:10px">Identificativo di questo account: <span class="codice">' + esc(ACC.uid) + '</span></p>';
    return h + '</section>';
  }
  if (codiceGruppo()) return ''; // 10/12: per gli ospiti niente sezione Gruppo di viaggio (l'accesso admin è in fondo alla pagina)
  if (false) {
    h += '<p style="margin-top:10px">Sei nel gruppo. ' + (statoGr.fase === 'errore' ? '<span class="err">' + esc(statoGr.errore) + '</span>' : statoGr.ultima ? 'Aggiornato il ' + esc(fmtOra.format(new Date(statoGr.ultima))) + '.' : '') + '</p><div class="azioni"><button class="btn chiaro piccolo" data-az="grAggiorna">Aggiorna</button></div>';
  } else h += '<p class="tenue" style="margin-top:12px">Per entrare nel gruppo apri il link d\'invito che trovi nel gruppo WhatsApp del viaggio.</p>' + htmlIncollaInvito();
  h += '<details class="piega" style="margin-top:14px"><summary>Sei l\'app admin?</summary>' + htmlAccesso('Accedi col tuo numero di cellulare per gestire il gruppo.') + '</details>';
  return h + '</section>';
}
function vistaGruppo(codice) {
  let h;
  if (!/^[a-z2-9]{16,40}$/.test(codice || '')) h = '<div class="pannello vuoto"><h3>Link non valido</h3><p class="tenue">Chiedi un link d\'invito all\'app admin.</p></div>';
  else if (codice === codiceGruppo()) h = '<div class="pannello vuoto"><h3>Sei già nel gruppo</h3><p><a class="chip" href="#viaggio">Vai al viaggio</a></p></div>';
  else h = '<div class="pannello pieno"><h3>Gruppo di viaggio Tutto Rajasthan</h3><p class="tenue">Per entrare serve il link d\'invito: lo trovi nel gruppo WhatsApp del viaggio o lo chiedi all\'organizzatore.</p>' + htmlIncollaInvito() + '</div>';
  return { titolo: 'Gruppo di viaggio', html: h, indietro: '#viaggio' };
}
async function entraNelGruppo(codice, nome) {
  if (codiceGruppo() !== codice) { GR = {}; LS.set('rj.gr', GR); }
  LS.set('rj.gruppo', codice); GRV = null;
  if (nome) salvaNome(nome); else if (io().n) salvaNome(io().n);
  await grSincronizza(); location.hash = '#viaggio'; disegna();
}
async function azioneGruppo(az, el) {
  if (az === 'vota') {
    const d = el.dataset.data, pid = el.dataset.id, me = io().id;
    grScrivi({ ['voti/' + d + '/' + me]: votoDi(d) === pid ? null : pid });
    disegna(); return true;
  }
  if (az === 'salvaNome') { salvaNome($('#fNome').value); disegna(); return true; }
  if (az === 'salvaProposta') { salvaProposta(); return true; }
  if (az === 'selLuogo') { selezionaLuogo(el.dataset.k); disegna(); return true; }
  if (az === 'su' || az === 'giu') { const s = BOZZA.sel, i = +el.dataset.i, j = az === 'su' ? i - 1 : i + 1; if (j >= 0 && j < s.length) { [s[i], s[j]] = [s[j], s[i]]; BOZZA.modo = 'mano'; BOZZA.msgOrdine = ''; } disegna(); return true; }
  if (az === 'calcolaOrdine') { el.disabled = true; el.textContent = 'Calcolo…'; await calcolaOrdine(); disegna(); return true; }
  if (az === 'apriAgg') { AG_RITORNO = null; AGG = { tappa: el.dataset.tappa, tipo: el.dataset.tipo, tipo0: el.dataset.tipo, fase: 'cerca' }; sessioneCerca = ''; salvaSchedaTappa(el.dataset.tappa, { v: 'vedere', m: 'mangiare', d: 'dormire' }[el.dataset.tipo]); disegna(); const i = $('#fCerca'); if (i) { i.focus(); i.scrollIntoView({ block: 'center' }); } return true; }
  if (az === 'chiudiAgg') { AGG = null; RM = null; sessioneCerca = ''; if (AG_RITORNO) { const d = AG_RITORNO.data; AG_RITORNO = null; location.hash = '#itinerari/' + d; return true; } disegna(); return true; }
  if (az === 'apriRM') { const i = $('#fCerca'); cercaSuMappa(i ? i.value.trim() : ''); return true; }
  if (az === 'chiudiRM') { RM = null; disegna(); return true; }
  if (az === 'sceltaRM') { RM.scelto = el.dataset.pid; disegna(); const sc = $('.ricerca-mappa .scelto'); if (sc) sc.scrollIntoView({ block: 'center' }); return true; }
  if (az === 'aggiungiPostoTappa') {
    const pid = el.dataset.pid, gia = postiDi(AGG.tappa).find((p) => p.pid === pid || somiglianza(p.n, el.dataset.n) >= 0.99);
    if (gia) { const e = $('#errAgg'); e.textContent = '"' + gia.n + '" c\'è già in questa tappa.'; e.hidden = false; return true; }
    Object.assign(AGG, { fase: 'scheda', pid, n: el.dataset.n, nG: el.dataset.n, nota: '', info: null }); RM = null;
    sessioneCerca = ''; disegna(); cercaInfo(); return true;
  }
  if (az === 'salvaPosto') { salvaPosto(); return true; }
  if (az === 'modPosto') {
    const p = postoDa(el.dataset.tappa, el.dataset.id); if (!p) return true;
    AGG = { tappa: p.tappa, tipo: p.tipo, tipo0: p.tipo, fase: 'scheda', id: p.id, base: !!p.base, pid: p.pid || '', n: p.n, nG: p.nG || '', d: p.d || '', nota: p.nota || '' };
    disegna(); const f = $('#agg'); if (f) f.scrollIntoView({ block: 'center' }); return true;
  }
  if (az === 'delPosto') {
    if (!el.dataset.conferma) { el.dataset.conferma = '1'; el.textContent = 'Conferma: elimina'; return true; }
    const p = postoDa(el.dataset.tappa, el.dataset.id); if (!p) return true;
    const me = io();
    grScrivi({ ['posti/' + p.id]: p.base ? { cancellato: true, tappa: p.tappa, tipo: p.tipo, n: p.n, autore: { id: me.id, n: me.n }, mod: Date.now() } : null });
    disegna(); return true;
  }
  if (az === 'aggiungiPosto') {
    const tipo = BOZZA.cercaTipo || 'v', gg = CONT.giorni.find((x) => x.data === BOZZA.data);
    if (!io().n) { const e = $('#errProp'); e.textContent = 'Scrivi il tuo nome qui sopra prima di aggiungere posti.'; e.hidden = false; return true; }
    const tid = BOZZA.cercaTappa || gg.tappe[0], id = aggiungiPostoGruppo(tid, tipo, el.dataset.pid, el.dataset.n);
    const k = 'p|' + (postoDa(tid, id) ? tid : gg.tappe.find((x) => postoDa(x, id)) || tid) + '|' + id;
    if (BOZZA.sel.indexOf(k) < 0) BOZZA.sel.push(k);
    sessioneCerca = ''; RM = null; gpPosto(el.dataset.pid).catch(() => null).then(() => disegnaSePossibile()); disegna(); return true;
  }
  if (az === 'ritira') {
    if (!el.dataset.conferma) { el.dataset.conferma = '1'; el.textContent = 'Conferma: ritira'; return true; }
    const data = BOZZA.data, id = BOZZA.editId, w = { ['proposte/' + id]: null };
    Object.entries((gruppo().voti || {})[data] || {}).forEach(([chi, v]) => { if (v === id && chi === io().id) w['voti/' + data + '/' + chi] = null; });
    grScrivi(w); BOZZA = null; location.hash = '#itinerari/' + data; return true;
  }
  if (az === 'creaGruppo' || az === 'entra') {
    const n = $('#fNome').value.trim(), err = $('#errGruppo');
    if (!n) { err.textContent = 'Scrivi il tuo nome: è quello che vedranno gli altri.'; err.hidden = false; return true; }
    if (!navigator.onLine) { err.textContent = 'Serve la rete per entrare nel gruppo.'; err.hidden = false; return true; }
    if (!ACC) { err.textContent = 'Prima accedi.'; err.hidden = false; return true; }
    if (az === 'entra') { await entraNelGruppo(el.dataset.codice, n); return true; }
    return true;
  }
  if (az === 'esciAccount') { esciAccount(); disegna(); return true; }
  if (az === 'entraNome') {
    const box = el.closest('.accesso') || document, err = box.querySelector('#errGruppo'), n = box.querySelector('#fNome').value.trim(), pw = box.querySelector('#fPw').value;
    if (!navigator.onLine) { err.textContent = 'Serve la rete per entrare.'; err.hidden = false; return true; }
    el.disabled = true;
    try { await entraConNome(el.dataset.codice, n, pw, el.dataset.invito || ''); } catch (e) { err.textContent = e.message; err.hidden = false; el.disabled = false; }
    return true;
  }
  if (az === 'cambiaPw') {
    const err = $('#errPw'), pw = $('#fPwNuova').value;
    try {
      if (!pinValido(pw)) throw new Error(ERR_ACC.WEAK_PASSWORD);
      const j = await chiamaAuth('accounts:update', { idToken: await tokenAcc(), password: pwDaPin(pw), returnSecureToken: true });
      LS.set('rj.pin', pw);
      const nome = ACC.nome; salvaAcc(Object.assign({ localId: ACC.uid }, j), 'nome'); ACC.nome = nome; LS.set('rj.acc', ACC);
      err.textContent = 'PIN cambiato.'; err.hidden = false; err.className = 'tenue';
    } catch (e) { err.textContent = e.message; err.hidden = false; }
    return true;
  }
  if (az === 'invita') {
    const link = location.origin + location.pathname + '#gruppo/' + codiceGruppo(), msg = $('#msgGruppo');
    const testo = 'L\'app del nostro viaggio in Rajasthan: apri il link, scegli nome e PIN e installala.';
    try { if (navigator.share) { await navigator.share({ title: 'Tutto Rajasthan, gruppo di viaggio', text: testo, url: link }); return true; } } catch (x) { if (x && x.name === 'AbortError') return true; }
    try { await navigator.clipboard.writeText(testo + ' ' + link); msg.textContent = 'Link copiato: incollalo nel gruppo WhatsApp.'; } catch (x) { msg.textContent = link; }
    return true;
  }
  if (az === 'grAggiorna') { await grSincronizza(); disegna(); return true; }
  if (az === 'esciGruppo') {
    if (!el.dataset.conferma) { el.dataset.conferma = '1'; el.textContent = 'Conferma: esci'; return true; }
    LS.del('rj.gruppo'); GR = {}; coda = {}; GRV = null; LS.set('rj.gr', GR); LS.set('rj.grCoda', coda); statoGr = { fase: 'fermo', errore: '', ultima: 0 }; disegna(); return true;
  }
  return false;
}

/* ---------- Da fare: voci del gruppo (tutti vedono chi le ha fatte) e voci personali ----------
   Gruppo: voci dell'app in tappe.json (daFare, id "b-…") più cose/{id} = {t, n, autore {id, n}, ts} nel ramo del gruppo;
   chi l'ha fatta: cose/{id}/fatti/{uid} = ora. Personali: privati/{uid}/cose/{id} = {t, n, fatto, ts},
   leggibili solo da chi le ha scritte (fuori dal ramo del gruppo, che tutti i compagni possono leggere). */
let MIE = LS.get('rj.mie', {});            // ultima copia delle voci personali
let codaMie = LS.get('rj.mieCoda', {});    // scritture in attesa: id -> voce (null = cancella)
let statoMie = { errore: '' }, mieInCorso = false, timerMie = null;
let DF = { aperta: '' };                   // voce in modifica
function mieTutte() { const x = Object.assign({}, MIE); Object.keys(codaMie).forEach((k) => { if (codaMie[k] === null) delete x[k]; else x[k] = codaMie[k]; }); return x; }
function mieScrivi(id, val) { codaMie[id] = val; LS.set('rj.mieCoda', codaMie); clearTimeout(timerMie); timerMie = setTimeout(mieSincronizza, 800); }
async function mieSincronizza() {
  if (!FIREBASE_DB || !ACC || mieInCorso || !navigator.onLine) return;
  mieInCorso = true;
  try {
    const tok = await tokenAcc(), u = FB() + '/privati/' + encodeURIComponent(ACC.uid) + '/cose.json?auth=' + encodeURIComponent(tok);
    const invio = Object.assign({}, codaMie);
    if (Object.keys(invio).length) {
      const r = await fetch(u, { method: 'PATCH', body: JSON.stringify(invio) });
      if (!r.ok) throw new Error(r.status === 401 || r.status === 403 ? 'Le tue voci non si possono salvare adesso: avvisa l\'app admin.' : 'Il database ha risposto con un errore (' + r.status + ').');
      Object.keys(invio).forEach((k) => { if (JSON.stringify(codaMie[k]) === JSON.stringify(invio[k])) delete codaMie[k]; });
      LS.set('rj.mieCoda', codaMie);
    }
    const r2 = await fetch(u);
    if (!r2.ok) throw new Error(r2.status === 401 || r2.status === 403 ? 'Le tue voci non si possono caricare adesso: avvisa l\'app admin.' : 'Il database ha risposto con un errore (' + r2.status + ').');
    MIE = (await r2.json()) || {}; LS.set('rj.mie', MIE); statoMie.errore = '';
  } catch (e) { statoMie.errore = /fetch|Network|Load failed/i.test(e.message) ? '' : e.message; }
  mieInCorso = false;
  if (rotta.nome === 'dafare') disegnaSePossibile();
}
function coseGruppo() {
  const g = gruppo().cose || {};
  const base = (CONT.daFare || []).map((x) => Object.assign({}, x, { base: true, fatti: (g[x.id] || {}).fatti || {} }));
  const agg = Object.entries(g).filter(([k, x]) => !/^b-/.test(k) && x && x.t).map(([k, x]) => Object.assign({}, x, { id: k, fatti: x.fatti || {} })).sort((a, b) => (a.ts || 0) - (b.ts || 0));
  return base.concat(agg);
}
function puoiCambiareCosa(x) { return !x.base && (superadmin() || (x.autore && x.autore.id === io().id)); }
function nomiPersone(ids) { return ids.map((k) => k === io().id ? 'tu' : ((gruppo().persone || {})[k] || {}).n || 'qualcuno'); }
function htmlModificaCosa(x, dove) {
  return '<div class="df-mod"><label>Che cosa<input id="dfT" maxlength="200" value="' + esc(x.t || '') + '"></label><label>Nota (facoltativa)<textarea id="dfN" maxlength="1000">' + esc(x.n || '') + '</textarea></label>' +
    '<div class="azioni larghe"><button class="btn piccolo" data-az="dfSalva" data-id="' + esc(x.id) + '" data-dove="' + dove + '">Salva</button><button class="btn chiaro piccolo" data-az="dfChiudi">Annulla</button><button class="btn pericolo piccolo" data-az="dfElimina" data-id="' + esc(x.id) + '" data-dove="' + dove + '">Elimina</button></div></div>';
}
function vistaDaFare() {
  const nel = !!(codiceGruppo() && ACC), pers = Object.entries(gruppo().persone || {}).filter(([k]) => !((gruppo().meta || {}).bloccati || {})[k]).map(([k]) => k);
  let h = '<p class="tenue df-intro">Le voci <b>del gruppo</b> le vedono tutti, con chi le ha già fatte. Le voci <b>solo per te</b> le vedi solo tu' + (nel ? '' : ', su questo telefono') + '.</p>';
  if (!nel) h += '<div class="pannello"><p>Per segnare le voci del gruppo e vedere chi le ha fatte, entra dal link d\'invito che trovi nel gruppo WhatsApp.</p></div>';
  h += '<section class="pannello"><h2>Per il gruppo</h2><ul class="lista df">';
  coseGruppo().forEach((x) => {
    const chi = Object.keys(x.fatti).filter((k) => pers.indexOf(k) >= 0), mio = !!x.fatti[io().id];
    if (DF.aperta === 'g|' + x.id) { h += '<li>' + htmlModificaCosa(x, 'g') + '</li>'; return; }
    h += '<li class="' + (mio ? 'fatto' : '') + '"><button class="spunta' + (mio ? ' on' : '') + '" data-az="dfFattoG" data-id="' + esc(x.id) + '" aria-pressed="' + mio + '" aria-label="Fatto da me: ' + esc(x.t) + '"' + (nel ? '' : ' disabled') + '></button><div class="corpo-df"><h3>' + esc(x.t) + '</h3>';
    if (x.n) h += '<p>' + testoAParagrafi(x.n) + '</p>';
    const manca = pers.filter((k) => chi.indexOf(k) < 0);
    if (pers.length) h += '<p class="df-chi"><span class="et' + (manca.length ? '' : ' fatta') + '">' + chi.length + ' di ' + pers.length + '</span>' + (chi.length ? ' Fatto: ' + esc(nomiPersone(chi).join(', ')) + '.' : '') + (manca.length && chi.length ? ' Manca: ' + esc(nomiPersone(manca).join(', ')) + '.' : '') + '</p>';
    if (!x.base && !(x.autore && /\//.test(x.autore.n || ''))) h += '<p class="tenue df-autore">Aggiunta da ' + esc(x.autore && x.autore.id === io().id ? 'te' : (x.autore && x.autore.n) || 'qualcuno') + '</p>';
    if (puoiCambiareCosa(x)) h += '<p class="comandi"><button class="link-btn" data-az="dfApri" data-id="' + esc(x.id) + '" data-dove="g">Modifica</button></p>';
    h += '</div></li>';
  });
  h += '</ul></section>';
  const mie = Object.entries(mieTutte()).map(([k, x]) => Object.assign({}, x, { id: k })).sort((a, b) => (!!a.fatto - !!b.fatto) || (a.ts || 0) - (b.ts || 0));
  h += '<section class="pannello"><h2>Solo per te</h2>';
  if (statoMie.errore) h += '<p class="err">' + esc(statoMie.errore) + '</p>';
  if (!mie.length) h += '<p class="tenue">Nessuna voce. Aggiungine una qui sotto scegliendo "Solo per me".</p>';
  else {
    h += '<ul class="lista df">';
    mie.forEach((x) => {
      if (DF.aperta === 'p|' + x.id) { h += '<li>' + htmlModificaCosa(x, 'p') + '</li>'; return; }
      h += '<li class="' + (x.fatto ? 'fatto' : '') + '"><button class="spunta' + (x.fatto ? ' on' : '') + '" data-az="dfFattoP" data-id="' + esc(x.id) + '" aria-pressed="' + !!x.fatto + '" aria-label="Fatto: ' + esc(x.t) + '"></button><div class="corpo-df"><h3>' + esc(x.t) + '</h3>' + (x.n ? '<p>' + testoAParagrafi(x.n) + '</p>' : '') +
        '<p class="comandi"><button class="link-btn" data-az="dfApri" data-id="' + esc(x.id) + '" data-dove="p">Modifica</button></p></div></li>';
    });
    h += '</ul>';
  }
  h += '</section>';
  h += '<section class="pannello"><h2>Aggiungi una voce</h2><label>Che cosa<input id="dfNuova" maxlength="200" placeholder="Per esempio: comprare un adattatore per le prese"></label>' +
    '<div class="scelta-completo" role="radiogroup" aria-label="Per chi">' + [['p', 'Solo per me'], ['g', 'Per il gruppo']].map(([k, n], i) => '<label class="pill' + (i === 0 ? ' on' : '') + '"><input type="radio" name="dfDove" value="' + k + '"' + (i === 0 ? ' checked' : '') + (k === 'g' && !nel ? ' disabled' : '') + '>' + n + '</label>').join('') + '</div>' +
    '<p class="err" id="errDf" hidden></p><div class="azioni larghe"><button class="btn" data-az="dfAggiungi">Aggiungi</button></div></section>';
  return { titolo: 'Da fare', html: h };
}
async function azioneDaFare(az, el) {
  const id = el.dataset.id;
  if (az === 'dfFattoG') {
    if (!codiceGruppo() || !ACC) return true;
    const x = coseGruppo().find((c) => c.id === id); if (!x) return true;
    grScrivi({ ['cose/' + id + '/fatti/' + io().id]: x.fatti[io().id] ? null : Date.now() }); disegna(); return true;
  }
  if (az === 'dfFattoP') { const x = mieTutte()[id]; if (x) { mieScrivi(id, Object.assign({}, x, { fatto: !x.fatto })); disegna(); } return true; }
  if (az === 'dfApri') { DF.aperta = el.dataset.dove + '|' + id; disegna(); const i = $('#dfT'); if (i) i.focus(); return true; }
  if (az === 'dfChiudi') { DF.aperta = ''; disegna(); return true; }
  if (az === 'dfSalva') {
    const t = $('#dfT').value.trim().slice(0, 200), n = $('#dfN').value.trim().slice(0, 1000); if (!t) { $('#dfT').focus(); return true; }
    if (el.dataset.dove === 'p') { const x = mieTutte()[id]; if (x) mieScrivi(id, Object.assign({}, x, { t, n })); }
    else grScrivi({ ['cose/' + id + '/t']: t, ['cose/' + id + '/n']: n });
    DF.aperta = ''; disegna(); return true;
  }
  if (az === 'dfElimina') {
    if (!el.dataset.conferma) { el.dataset.conferma = '1'; el.textContent = 'Conferma: elimina'; return true; }
    if (el.dataset.dove === 'p') mieScrivi(id, null); else grScrivi({ ['cose/' + id]: null });
    DF.aperta = ''; disegna(); return true;
  }
  if (az === 'dfAggiungi') {
    const i = $('#dfNuova'), t = i.value.trim().slice(0, 200), dove = (document.querySelector('input[name="dfDove"]:checked') || {}).value || 'p', err = $('#errDf');
    if (!t) { err.textContent = 'Scrivi che cosa c\'è da fare.'; err.hidden = false; i.focus(); return true; }
    const nid = 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    if (dove === 'g') { if (!codiceGruppo() || !ACC) return true; grScrivi({ ['cose/' + nid]: { t, n: '', autore: { id: io().id, n: io().n || '' }, ts: Date.now() } }); }
    else mieScrivi(nid, { t, n: '', fatto: false, ts: Date.now() });
    disegna(); return true;
  }
  return false;
}
// La scheda "Da fare" è stata tolta (3/12): se una pagina vecchia in cache ce l'ha ancora, la toglie lo script.
function aggiungiSchedaDaFare() { document.querySelectorAll('.tab [data-tab="dafare"], .tab [data-tab="diario"]').forEach((a) => a.remove()); }

let rotta = { nome: 'viaggio', arg: '' };
// Pila del "indietro" per la sessione: ogni pagina lasciata con un link resta in pila con posizione e sezioni aperte.
// Il tasto indietro (e il gesto del telefono) riporta lì; i tab in basso ripartono da zero.
const PILA = (() => { try { return JSON.parse(sessionStorage.getItem('rj.pila')) || []; } catch (e) { return []; } })();
let HASH_QUI = location.hash || '#viaggio', DA_TAB = false, RIPRISTINO = null;
// Scheda aperta in ogni tappa: vale per la sessione (sessionStorage); a un nuovo avvio si riparte da Info.
function schedeTappa() { try { return JSON.parse(sessionStorage.getItem('rj.schedeTappa')) || {}; } catch (e) { return {}; } }
function salvaSchedaTappa(tid, k) { const m = schedeTappa(); m[tid] = k; try { sessionStorage.setItem('rj.schedeTappa', JSON.stringify(m)); } catch (e) { /* niente */ } }
try { localStorage.removeItem('rj.schedeTappa'); } catch (e) { /* niente */ }
function salvaPila() { try { sessionStorage.setItem('rj.pila', JSON.stringify(PILA.slice(-30))); } catch (e) { /* niente */ } }
function cambioRotta() {
  const nuovo = location.hash || '#viaggio';
  if (nuovo === HASH_QUI) return;
  const cima = PILA[PILA.length - 1];
  if (DA_TAB) PILA.length = 0;
  else if (cima && cima.h === nuovo) {
    RIPRISTINO = PILA.pop();
    const mt = /^#tappa\/([^/]+)/.exec(nuovo); if (mt && RIPRISTINO.s) salvaSchedaTappa(mt[1], RIPRISTINO.s); // la scheda da cui si era partiti (es. Mangiare)
  } else {
    const mt = /^#tappa\/([^/]+)/.exec(HASH_QUI);
    PILA.push({ h: HASH_QUI, y: Math.round(window.scrollY), a: [...$('#vista').querySelectorAll('details')].map((d) => d.open), s: mt ? schedeTappa()[mt[1]] || 'info' : '' });
  }
  DA_TAB = false; HASH_QUI = nuovo; salvaPila();
}
function ripristina() {
  const r = RIPRISTINO; if (!r) return;
  const dd = $('#vista').querySelectorAll('details'); if (r.a && dd.length === r.a.length) dd.forEach((d, i) => { d.open = r.a[i]; });
  window.scrollTo(0, r.y);
  setTimeout(() => { window.scrollTo(0, r.y); RIPRISTINO = null; }, 60); // dopo le immagini e le ancore
}
let disegnoRimandato = false;
function leggiRotta() {
  const h = decodeURIComponent(location.hash.replace(/^#/, ''));
  const i = h.indexOf('/');
  rotta = i < 0 ? { nome: h || 'viaggio', arg: '' } : { nome: h.slice(0, i), arg: h.slice(i + 1) };
}
function staScrivendo() {
  const a = document.activeElement;
  return a && $('#vista').contains(a) && (a.tagName === 'TEXTAREA' || a.tagName === 'INPUT');
}
// Ridisegno in sottofondo (sincronizzazione, meteo): se non è cambiato niente non si tocca la pagina; altrimenti si tengono posizione e sezioni aperte.
function disegnaSePossibile() { if (staScrivendo() || $('#dlg').open) { disegnoRimandato = true; return; } if (rotta.nome === 'itinerari' && (AG.drag || AG.press)) return; disegna(true); if (rotta.nome === 'itinerari') disegnaAgenda(); }
let ULTIMO_HTML = '', ULTIMA_ROTTA = '';

function disegna(sfondo) {
  disegnoRimandato = false;
  const v = $('#vista');
  if (!CONT) { v.innerHTML = '<div class="pannello vuoto"><h3>Contenuti non ancora scaricati</h3><p class="tenue">Apri l\'app una volta con la rete attiva: poi funziona anche senza.</p></div>'; return; }
  const viste = { viaggio: vistaViaggio, giorno: vistaItinerari, itinerari: vistaItinerari, proponi: (a) => vistaItinerari(String(a).split('/')[0]), gruppo: vistaGruppo, invito: vistaInvito, installa: vistaInstalla, admin: vistaAdmin, dafare: vistaViaggio, tappe: vistaTappe, tappa: vistaTappa, generali: vistaConsigli, consigli: vistaConsigli, liste: vistaListe, sim: vistaSim, foto: vistaFoto, impostazioni: vistaImpostazioni, scelta: vistaScelta };
  aggiornaModoOspite();
  const dentro = ammesso(); document.body.classList.toggle('fuori', !dentro);
  if (!dentro && ROTTE_LIBERE.indexOf(rotta.nome) < 0) { rotta = { nome: 'porta', arg: '' }; viste.porta = vistaPorta; }
  if (!proprietario() && SEZ_PERSONALI.indexOf(rotta.nome) >= 0 && !(rotta.nome === 'foto' && fotoAperta())) rotta = { nome: 'viaggio', arg: '' };
  const f = viste[rotta.nome] || vistaViaggio;
  if (rotta.nome !== 'itinerari' && AG_ES_D) agSmetti();
  const r = f(rotta.arg), qui = rotta.nome + '/' + (rotta.arg || '');
  sfondo = sfondo && qui === ULTIMA_ROTTA;
  if (sfondo && r.html === ULTIMO_HTML) return;
  const y = window.scrollY, aperti = sfondo ? [...v.querySelectorAll('details')].map((d) => d.open) : null;
  ULTIMO_HTML = r.html; ULTIMA_ROTTA = qui;
  v.innerHTML = r.html;
  if (aperti) { const dd = v.querySelectorAll('details'); if (dd.length === aperti.length) dd.forEach((d, i) => { d.open = aperti[i]; }); }
  $('#titolo').textContent = r.titolo;
  $('#back').hidden = !(r.indietro || PILA.length); $('#back').dataset.dove = r.indietro || '';
  const tab = { scelta: 'itinerari', tappa: 'tappe', sim: 'liste', giorno: 'itinerari', proponi: 'itinerari', gruppo: 'viaggio', invito: 'viaggio', installa: 'impostazioni', admin: 'impostazioni' }[rotta.nome] || rotta.nome;
  document.querySelectorAll('.tab a').forEach((a) => { const q = a.dataset.tab === tab; a.classList.toggle('qui', q); if (q) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  aggiornaStato();
  if (r.dopo) r.dopo(sfondo); // sfondo: ridisegno automatico (meteo, sincronizzazione, Google), senza riportare alle ancore
  if (sfondo) window.scrollTo(0, y);
  caricaDatiGoogle();
}

function prossimaScadenza() {
  // In apertura solo cose ancora davanti: le voci con una data già passata restano nella lista Scadenze.
  const oggi = oggiIso();
  const aperte = voci('scadenze').filter((v) => !v.fatto && (!v.data || v.data >= oggi));
  if (!aperte.length) return null;
  const conData = aperte.filter((v) => v.data).sort((a, b) => a.data.localeCompare(b.data));
  const senza = aperte.filter((v) => !v.data).sort(perOrdine);
  // Una voce datata entro tre giorni passa davanti a quelle senza data, che sono "da fare appena puoi".
  if (conData.length && giorniTra(oggi, conData[0].data) <= 3) return conData[0];
  return senza[0] || conData[0];
}
function vistaViaggio() {
  const oggi = oggiIso(), p = CONT.partenza, r = CONT.rientro;
  let h = !ACC && FIREBASE_DB && piattaforma() === 'installata' && !codiceGruppo() ? '<div class="pannello pieno" style="margin-bottom:16px"><h3>Entra nel gruppo</h3>' + htmlIncollaInvito() + '</div>' : '';
  h += '<section class="apertura">';
  if (oggi < p) { const n = giorniTra(oggi, p); h += '<h2 class="titolone">' + (n === 1 ? 'Domani si parte' : 'Tra ' + n + ' giorni si parte') + '</h2>'; }
  else if (oggi <= r) { const g = CONT.giorni.find((x) => x.data === oggi); h += '<h2 class="titolone">Giorno ' + (giorniTra(p, oggi) + 1) + ' di ' + (giorniTra(p, r) + 1) + (g ? ': ' + esc(g.titolo) : '') + '</h2>'; }
  else { h += '<h2 class="titolone">Viaggio concluso</h2>'; }
  h += '<p class="tenue date">Da ' + esc(fmtLungo.format(dataDa(p))) + ' a ' + esc(fmtLungo.format(dataDa(r))) + ' ' + dataDa(r).getFullYear() + '</p>';
  h += '<div class="nastro">' + notti().map((t) => '<a href="#tappa/' + esc(t.id) + '" aria-label="' + esc(t.nome) + '">' + arco(t.colore, 40) + '</a>').join('') + '</div>';
  { const nn = notti(); h += '<div class="nastro-leg"><span>' + esc(nn[0].nome) + '</span><span>' + esc(nn[nn.length - 1].nome) + '</span></div>'; }
  const gOggi = CONT.giorni.find((x) => x.data === oggi), tOggi = tappaDelGiorno(gOggi);
  const m = tOggi && METEO && METEO.per[tOggi.id];
  if (m && m.ora) h += '<a class="oggi-meteo" href="#tappa/' + esc(tOggi.id) + '"' + stileCitta(tOggi) + '><span class="gradi">' + gradi(m.ora.t) + '</span><span><b>' + esc(tOggi.nome) + ', ' + esc(cielo(m.ora.c)) + '</b><br>' + (m.aria && m.aria.aqi != null ? 'Aria ' + esc(aria(m.aria.aqi)) : '') + '</span></a>';
  const ps = oggi <= r && proprietario() ? prossimaScadenza() : null;
  if (ps) h += '<a class="prossima" href="#liste/scadenze">' + ICO.campana + '<div><b>' + esc(ps.titolo) + '</b><span>' + (ps.data ? esc(fmtBreve.format(dataDa(ps.data))) + ', ' + esc(quantoManca(ps.data)) : 'Prossima cosa da fare') + '</span></div></a>';
  h += '</section><h2 class="sez">Temperature del viaggio</h2><div class="pannello pieno">' + graficoViaggio() + '</div><h2 class="sez">Giorno per giorno</h2>';
  h += '<p class="tenue" style="margin-bottom:22px">' + (CONT.calendarioStimato ? 'Calendario stimato: fa fede il programma del coordinatore.' : 'Dal programma dettagliato del coordinatore del 5 dicembre: il foglio notizie definitivo può cambiare qualcosa.') + '</p>';
  h += '<ol class="filo">';
  CONT.giorni.forEach((g, i) => {
    const cl = g.data === oggi ? ' class="oggi"' : (g.data < oggi ? ' class="passato"' : '');
    const t0 = tappaDelGiorno(g);
    h += '<li' + cl + stileCitta(t0) + '><span class="perla">' + (i + 1) + '</span><div class="cosa"><span class="quando">' + esc(fmtLungo.format(dataDa(g.data))) + '</span><h3>' + esc(g.titolo) + '</h3>';
    if (g.nota) h += '<p class="tenue">' + esc(g.nota) + '</p>';
    if (g.voli) h += htmlVoli(g.voli);
    h += '<div class="azioni">' + g.tappe.map((id) => { const t = tappa(id); return t ? '<a class="chip citta" href="#tappa/' + esc(id) + '"' + stileCitta(t) + '>' + esc(t.nome) + '</a>' : ''; }).join('');
    if (g.tappe.length) h += '<a class="chip" href="#itinerari/' + esc(g.data) + '">' + ICO.bussola + 'Programma</a>';
    h += '</div>';
    if (g.tappe.length) { const r = riassuntoGiornata(g); if (r) h += '<a class="in-testa" href="#itinerari/' + esc(g.data) + '">' + esc(r) + '</a>'; }
    h += '</div>';
    h += '</li>';
  });
  h += '</ol><p class="pie">Tutto Rajasthan è l\'app del nostro viaggio: calendario, tappe, piatti, meteo e programmi del giorno, anche senza rete.</p>';
  return { titolo: 'Tutto Rajasthan', html: h, dopo() { const o = $('.filo .oggi'); if (o) o.scrollIntoView({ block: 'center' }); } };
}

// Scelte da fare insieme (dati in tappe.json → scelte): l'app spiega le opzioni, il gruppo vota su WhatsApp.
function scelte() { return (CONT && CONT.scelte) || []; }
function luogoRif(r) { const t = r && tappa(r.tappa); return t && r.t ? (t.vedere || []).find((v) => v.t === r.t) || null : null; }
// Scheda del luogo dell'opzione: apre il popup dal basso, come nei Programmi.
function linkRif(r) {
  if (!r || !r.t || !luogoRif(r)) return '';
  const p = postoDa(r.tappa, idBase(r.tappa, 'v', r.t)); if (!p) return '';
  return '<a class="link-btn" href="' + esc(hrefPosto(r.tappa, p.id)) + '" data-pop="' + esc(r.tappa + '|' + p.id) + '">Scheda del luogo</a>';
}
function dataScelta(x) { const t = tappa(x.tappa); return fmtLungo.format(dataDa(x.data)) + (t ? ', ' + t.nome : ''); }
const ICO_BIVIO = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21v-6.5L6.5 9M12 14.5 17.5 9"/><path d="M4 11.5V7h4.5M20 11.5V7h-4.5"/></svg>';
// Nei Programmi, sopra l'agenda: una carta con le scelte del giorno.
function htmlScelteGiorno(data) {
  const sc = scelte().filter((x) => x.data === data);
  if (!sc.length) return '';
  return '<div class="scelte-carta"><div class="testa">' + ICO_BIVIO + '<b>' + (sc.length === 1 ? 'Una scelta per oggi' : sc.length + ' scelte per oggi') + '</b></div>' +
    sc.map((x) => '<a href="#scelta/' + esc(x.id) + '"><span><b>' + esc(x.titolo) + '</b></span>' + ICO.freccia + '</a>').join('') + '</div>';
}
function htmlScelteAperte() {
  const oggi = oggiIso(), sc = scelte().filter((x) => x.data >= oggi);
  if (!sc.length) return '';
  return '<div class="pannello"><ul class="schede-foto">' + sc.map((x) => '<li><a href="#scelta/' + esc(x.id) + '"><h3>' + esc(x.titolo) + '</h3><p>' + esc(dataScelta(x)) + '</p>' + ICO.freccia + '</a></li>').join('') + '</ul></div>';
}
function testoScelta(x) {
  const r = [dataScelta(x) + ':', x.titolo, ''];
  x.opzioni.forEach((o) => r.push('• ' + o.t + (o.pro && o.pro[0] ? ': ' + o.pro[0] : '')));
  r.push('', 'Pro e contro nell\'app:');
  return r.join('\n');
}
function vistaScelta(arg) {
  const x = scelte().find((q) => q.id === arg);
  if (!x) return { titolo: 'Scelte', html: htmlScelteAperte() || '<div class="pannello vuoto"><h3>Nessuna scelta in programma</h3></div>', indietro: '#itinerari' };
  let h = '<p class="tenue intro-giorno">' + esc(dataScelta(x)) + '</p>';
  h += '<div class="pannello pieno"><p>' + esc(x.contesto) + '</p>' + (x.nota ? '<p class="tenue">' + esc(x.nota) + '</p>' : '') + '</div>';
  x.opzioni.forEach((o) => {
    const l = luogoRif(o.rif);
    h += '<section class="pannello pieno opzione"><h3>' + esc(o.t) + '</h3>' + (o.d ? '<p class="tenue">' + esc(o.d) + '</p>' : '');
    if (l && o.rif.foto !== false) h += htmlFotoVoce(l);
    h += '<ul class="pro-contro">' + (o.pro || []).map((t) => '<li class="pro">' + esc(t) + '</li>').join('') + (o.contro || []).map((t) => '<li class="contro">' + esc(t) + '</li>').join('') + '</ul>';
    const cmd = linkRif(o.rif);
    if (cmd) h += '<p class="comandi">' + cmd + '</p>';
    h += '</section>';
  });
  h += '<div class="pannello pieno"><h3>Scegliete nel gruppo</h3><p class="tenue">Condividi il riassunto nel gruppo WhatsApp, poi crea lì un sondaggio con le opzioni: ' + x.opzioni.map((o) => esc(o.t)).join(', ') + '.</p><div class="azioni"><button class="btn" data-az="condScelta" data-id="' + esc(x.id) + '">Condividi</button></div><p class="tenue" id="msgScelta" aria-live="polite"></p></div>';
  return { titolo: 'Scelta', html: h, indietro: '#itinerari/' + x.data };
}
async function condividiScelta(x) {
  const testo = testoScelta(x), link = location.href.split('#')[0] + '#scelta/' + x.id, msg = $('#msgScelta');
  try { if (navigator.share) { await navigator.share({ title: x.titolo, text: testo, url: link }); return; } } catch (e) { if (e && e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(testo + ' ' + link); if (msg) msg.textContent = 'Testo copiato: incollalo nel gruppo WhatsApp e aggiungi il sondaggio.'; } catch (e) { if (msg) msg.textContent = testo + ' ' + link; }
}

function vistaTappe() {
  let h = '<ul class="tappe">';
  CONT.tappe.forEach((t) => {
    const tutti = t.vedere.map((x) => 'v/' + slug(x.t)).concat(t.mangiare.map((x) => 'm/' + slug(x.t)));
    const fatti = tutti.filter((k) => { const s = voce('segni', t.id + '/' + k); return s && s.fatto; }).length;
    const sp = fatti ? ', ' + fatti + ' di ' + tutti.length + ' spuntati' : '';
    if (t.notte === false) { h += '<li class="sosta"' + stileCitta(t) + '><a href="#tappa/' + esc(t.id) + '">' + arco(t.colore, 22) + '<div><h3>' + esc(t.nome) + '</h3><p class="tenue">' + esc(t.quando.split(',')[0]) + ', di passaggio' + sp + '</p></div>' + ICO.freccia + '</a></li>'; return; }
    h += '<li' + stileCitta(t) + '><a href="#tappa/' + esc(t.id) + '">' + arco(t.colore, 46) + '<div><h3>' + esc(t.nome) + '</h3><p class="tenue">' + esc(t.quando) + sp + '</p>' + barraT(t.clima.min, t.clima.max) + '</div>' + ICO.freccia + '</a></li>';
  });
  h += '</ul><p class="pie">' + esc(CONT.avviso) + ' Contenuti aggiornati al ' + esc(fmtBreve.format(dataDa(CONT.aggiornato))) + ' ' + dataDa(CONT.aggiornato).getFullYear() + '.</p>';
  return { titolo: 'Tappe', html: h };
}

const PICCANTE = ['Non piccante', 'Poco piccante', 'Piccante', 'Molto piccante'];
function htmlEtichette(x) {
  if (x.piccante == null && x.veg == null) return '';
  let h = '<span class="etichette">' + (x.top ? (x.perche && x.perche.length ? x.perche.map((m) => '<span class="et et-top">' + esc(m) + '</span>').join('') : '<span class="et et-top">Da non perdere</span>') : '');
  if (x.piccante != null) h += '<span class="et pic p' + x.piccante + '"><i></i><i></i><i></i>' + PICCANTE[x.piccante] + '</span>';
  if (x.veg != null) h += '<span class="et">' + (x.veg ? 'Vegetariano' : 'Con carne') + '</span>';
  return h + '</span>';
}
// Voli del primo e dell'ultimo giorno: una scheda per città di partenza (Milano o Roma), da scegliere con i pulsanti.
// Tratte: [da, a, volo, partenza, arrivo]; "01:35 del 21" = arrivo il giorno dopo.
function oraVolo(x) { const m = /(\d{1,2}):(\d{2})(.*)$/.exec(String(x)) || []; return { hm: m[1] ? m[1].padStart(2, '0') + ':' + m[2] : String(x), min: m[1] ? +m[1] * 60 + +m[2] : 0, dopo: !!(m[3] && /del/.test(m[3])) }; }
function htmlVoli(voli) {
  const chiave = (v) => v.da.split(' ').slice(1).join(' '); // "Milano via Francoforte": uguale all'andata e al ritorno
  const scelto = Math.min(voli.length - 1, Math.max(0, voli.findIndex((v) => chiave(v) === LS.get('rj.volo', ''))));
  let h = '<div class="voli">';
  if (voli.length > 1) h += '<div class="volo-scelta" role="group" aria-label="Città">' + voli.map((v, i) => '<button class="' + (i === scelto ? 'on' : '') + '" data-az="volo" data-v="' + esc(chiave(v)) + '" aria-pressed="' + (i === scelto) + '">' + esc(v.da) + '</button>').join('') + '</div>';
  const v = voli[scelto];
  h += '<div class="volo-gr">';
  if (v.nota) h += '<p class="volo-nota">' + esc(v.nota) + '</p>';
  v.tratte.forEach(([a, b, n, p, r], i) => {
    const P = oraVolo(p), R = oraVolo(r);
    if (i > 0) {
      const A = oraVolo(v.tratte[i - 1][4]); let att = P.min - A.min; if (att < 0) att += 1440;
      h += '<p class="volo-scalo">Scalo a ' + esc(a) + ', ' + Math.floor(att / 60) + ' h' + (att % 60 ? ' ' + String(att % 60).padStart(2, '0') : '') + '</p>';
    }
    h += '<div class="tratta"><div class="t-ora"><b>' + esc(P.hm) + '</b><span>' + esc(a) + '</span></div>' +
      '<div class="t-linea" aria-hidden="true"><i></i>' + ICO.aereo + '<i></i></div>' +
      '<div class="t-ora dx"><b>' + esc(R.hm) + (R.dopo ? '<sup>+1</sup>' : '') + '</b><span>' + esc(b) + '</span></div>' +
      '<p class="t-volo">' + esc(n) + (R.dopo ? ', arrivo il giorno dopo' : '') + '</p></div>';
  });
  // Chi arriva da Milano dorme a Delhi Aerocity già la notte dell'arrivo (albergo dai posti del gruppo, nome solo per chi è nel gruppo).
  if (v.albergo) {
    const a = albergoNotte(v.albergo);
    h += '<p class="volo-alb">' + ICO.letto + '<span>Poi, in autonomia, ' + (a ? 'all\'<a class="ag-link" href="' + esc(hrefPosto(a.tappa, a.id)) + '" data-pop="' + esc(a.tappa + '|' + a.id) + '">' + esc(a.n) + '</a>' : 'all\'albergo di Delhi Aerocity') + ', vicino all\'aeroporto.</span></p>';
  }
  return h + '</div></div>';
}
function htmlFotoVoce(x) {
  if (!x.f || !x.f.url) return '';
  const f = x.f;
  return '<figure class="foto-voce"><img src="' + esc(f.url) + '" alt="' + esc(f.nota || x.t) + '" loading="lazy" decoding="async" crossorigin="anonymous" onerror="this.parentNode.hidden=true">' +
    '<figcaption>' + (f.nota ? esc(f.nota) + '. ' : '') + 'Foto <a href="' + esc(f.pagina) + '" target="_blank" rel="noopener">' + esc(f.autore) + '</a>, ' + esc(f.licenza) + ', Wikimedia Commons</figcaption></figure>';
}
function urlFotoVoci() {
  const u = new Set();
  (CONT ? CONT.tappe : []).forEach((t) => ['vedere', 'mangiare', 'artigianato'].forEach((k) => (t[k] || []).forEach((x) => { if (x.f && x.f.url) u.add(x.f.url); })));
  return [...u];
}
async function scaricaFotoVoci(msg) {
  msg = msg || { set textContent(v) {} };
  if (!('caches' in window)) { msg.textContent = 'Questo browser non permette di salvare le foto.'; return; }
  if (!navigator.onLine) { msg.textContent = 'Serve la connessione: riprova quando sei online.'; return; }
  const cache = await caches.open('rajasthan-foto'), lista = urlFotoVoci();
  let ok = 0, ko = 0;
  for (const u of lista) {
    if (await cache.match(u)) { ok++; continue; }
    try { const r = await fetch(u, { mode: 'cors' }); if (r.ok) { await cache.put(u, r); ok++; } else ko++; } catch (e) { ko++; }
    msg.textContent = 'Scaricate ' + ok + ' di ' + lista.length + '…';
  }
  msg.textContent = ko ? ok + ' foto salvate, ' + ko + ' non scaricate: riprova più tardi.' : 'Tutte le ' + ok + ' foto sono salvate e si vedranno anche offline.';
}
function htmlSegni(t, lista, k, titolo, etichetta) {
  if (!lista.length) return '';
  let h = '<h2 class="sez">' + arco(t.colore, 18) + titolo + '</h2><div class="pannello"><ul class="segni">';
  lista.forEach((x) => {
    const id = t.id + '/' + k + '/' + slug(x.t); const s = voce('segni', id); const on = !!(s && s.fatto);
    h += '<li id="' + k + '-' + esc(slug(x.t)) + '"><button class="spunta' + (on ? ' on' : '') + '" data-az="segno" data-id="' + esc(id) + '" aria-pressed="' + on + '" aria-label="' + esc(etichetta + ': ' + x.t) + '"></button>';
    const testa = '<h3>' + esc(x.t) + '</h3>' + (x.d ? '<p>' + esc(x.d) + '</p>' : '') + htmlEtichette(x);
    if (x.x && x.x.length) {
      h += '<details class="dett"><summary><div>' + testa + '</div>' + ICO.giu + '</summary>' + htmlFotoVoce(x) + '<dl>' + x.x.map((r) => '<dt>' + esc(r[0]) + '</dt><dd>' + (k === 'm' ? conLinkPiatti(r[1], t, x.t).h : esc(r[1])) + '</dd>').join('') + '</dl>' + (k === 'v' && x.q ? '<p class="riga-mappa">' + linkMappa(x.q) + '</p>' : '') + (x.w ? '<p class="riga-wiki">' + linkWiki(x.w) + '</p>' : '') + htmlDoveProvarlo(t, x) + '</details>';
    } else h += '<div>' + testa + '</div>';
    h += '</li>';
  });
  return h + '</ul></div>';
}
function htmlMeteo(t) {
  const gg = giorniDi(t.id), m = METEO && METEO.per[t.id], fresco = METEO && Date.now() - METEO.t < 2 * 3600e3;
  let h = '<div class="meteo">';
  if (m && m.ora) {
    h += '<div class="adesso">' + icoCielo(m.ora.c) + '<div><span class="k">' + (fresco ? 'Adesso' : 'Ultimo dato, ' + esc(fmtOra.format(new Date(METEO.t)))) + '</span><b class="grande">' + gradi(m.ora.t) + '</b><span>' + esc(cielo(m.ora.c)) + '</span></div></div>';
    if (m.aria && m.aria.aqi != null) h += '<div class="blocco"><span class="k">Qualità dell\'aria</span><p><b>' + esc(aria(m.aria.aqi)) + '</b>, indice ' + Math.round(m.aria.aqi) + '</p>' + scalaAria(m.aria.aqi) + '</div>';
  }
  h += '<div class="blocco"><span class="k">Di solito in questo periodo</span>' + barraT(t.clima.min, t.clima.max, m && m.ora && fresco ? m.ora.t : null) + '<p class="tenue">' + esc(t.clima.nota) + (m && m.ora && fresco ? ' Il pallino è la temperatura di adesso.' : '') + '</p></div>';
  const prev = m ? gg.filter((g) => m.giorni[g.data] && m.giorni[g.data].max != null) : [];
  if (prev.length) {
    h += '<div class="blocco"><span class="k">Previsioni per i tuoi giorni</span><div class="colonne">' + prev.map((g) => {
      const p = m.giorni[g.data];
      return '<div class="col" role="img" aria-label="' + esc(fmtBreve.format(dataDa(g.data)) + ': ' + cielo(p.c) + ', da ' + Math.round(p.min) + ' a ' + Math.round(p.max) + ' gradi') + '">' + icoCielo(p.c) + '<span class="v">' + gradi(p.max) + '</span><div class="asta"><i style="top:' + (100 - pctT(p.max)) + '%;height:' + Math.max(8, pctT(p.max) - pctT(p.min)) + '%"></i></div><span class="v">' + gradi(p.min) + '</span><span class="d">' + esc(fmtBreve.format(dataDa(g.data))) + '</span><span class="d">' + esc(cielo(p.c)) + '</span></div>';
    }).join('') + '</div></div>';
  } else if (gg.length && giorniTra(oggiIso(), gg[0].data) > 15) {
    h += '<div class="blocco"><span class="k">Previsioni per i tuoi giorni</span><p class="tenue">Disponibili da circa due settimane prima, dal ' + esc(fmtBreve.format(new Date(dataDa(gg[0].data).getTime() - 15 * 864e5))) + '.</p></div>';
  }
  if (gg.length) {
    const a = sole(gg[0].data, t.lat, t.lon, true), s = sole(gg[0].data, t.lat, t.lon, false);
    if (a && s) h += '<div class="blocco soli"><div><span class="k">Alba</span><b class="grande">' + a + '</b></div><div><span class="k">Tramonto</span><b class="grande">' + s + '</b></div><p class="tenue">Ora indiana, ' + esc(fmtBreve.format(dataDa(gg[0].data))) + '</p></div>';
  }
  return h + '</div>';
}
const SCHEDE_TAPPA = [['info', 'Info'], ['vedere', 'Luoghi'], ['foto', 'Foto'], ['artigianato', 'Artigianato'], ['piatti', 'Cucina'], ['mangiare', 'Dove mangiare'], ['dormire', 'Hotel']];
// Artigianato (8/12): prodotti tipici (`artigianato`) e posti dove comprarli (`negozi`, id `n-…`), dai dati dell'app.
const TIPO_NEG = { mercato: 'Mercato', negozio: 'Negozio', laboratorio: 'Laboratorio', museo: 'Museo con negozio' };
function htmlArtigianato(t) {
  const P = t.artigianato || [], N = t.negozi || [];
  const nDa = (id) => N.find((x) => x.id === id);
  const usatoDa = (id) => P.filter((p) => (p.dove || []).indexOf(id) >= 0);
  let h = '';
  if (P.length) {
    h += '<h2 class="sez">' + arco(t.colore, 18) + 'Cosa comprare</h2><div class="pannello"><ul class="segni artig">';
    P.forEach((x) => {
      const et = x.top ? '<span class="etichette">' + (x.perche && x.perche.length ? x.perche : ['Da non perdere']).map((m) => '<span class="et et-top">' + esc(m) + '</span>').join('') + '</span>' : '';
      const testa = '<h3>' + esc(x.t) + '</h3>' + (x.d ? '<p>' + esc(x.d) + '</p>' : '') + et;
      const dove = (x.dove || []).map(nDa).filter(Boolean);
      h += '<li id="a-' + esc(slug(x.t)) + '"><details class="dett"><summary><div>' + testa + '</div>' + ICO.giu + '</summary>' + htmlFotoVoce(x) + '<dl>' + (x.x || []).map((r) => '<dt>' + esc(r[0]) + '</dt><dd>' + esc(r[1]) + '</dd>').join('') + '</dl>' +
        (dove.length ? '<p class="piatti-qui"><span>Dove comprarlo:</span> ' + dove.map((n) => '<a class="et piatto" href="#tappa/' + esc(t.id) + '/n-' + esc(n.id) + '">' + esc(n.n) + '</a>').join('') + '</p>' : '') +
        (x.w ? '<p class="wiki-righe">' + (Array.isArray(x.w) ? x.w : [x.w]).map((w) => linkWiki(w, w.n ? w.n + ':' : '')).join('<br>') + '</p>' : '') + '</details></li>';
    });
    h += '</ul></div>';
  }
  if (N.length) {
    h += '<h2 class="sez">' + arco(t.colore, 18) + 'Dove comprare</h2><div class="pannello"><ul class="locali">';
    N.forEach((n) => {
      const cosa = usatoDa(n.id);
      h += '<li class="locale" id="n-' + esc(n.id) + '"><div class="loc-testa"><b>' + esc(n.n) + '</b></div>' + (n.zona ? '<p class="tenue">' + esc(n.zona) + '</p>' : '') + (n.cosa ? '<p>' + esc(n.cosa) + '</p>' : '') +
        '<span class="etichette"><span class="et">' + esc(TIPO_NEG[n.tipo] || 'Negozio') + '</span><span class="et">' + (n.prezzi === 'fissi' ? 'Prezzi fissi' : 'Prezzi da trattare') + '</span></span>' +
        (cosa.length ? '<p class="piatti-qui"><span>Qui trovi:</span> ' + cosa.map((p) => '<a class="et piatto" href="#tappa/' + esc(t.id) + '/a-' + esc(slug(p.t)) + '">' + esc(p.t) + '</a>').join('') + '</p>' : '') +
        (n.nota ? '<p class="tenue nota">' + esc(n.nota) + '</p>' : '') + '<p>' + linkMappa(n.n + ', ' + t.nome, '', n.pid) + '</p></li>';
    });
    h += '</ul></div>';
  }
  if (h) h += '<p class="tenue" style="margin-top:10px">Negozi trovati su Google Maps a dicembre 2026: orari e aperture possono cambiare. <a class="link" href="#consigli">Consigli per gli acquisti</a>: contrattare, commissioni, dogana.</p>';
  return h;
}
const senzaTitolo = (x) => x.replace(/^<h2 class="sez">[\s\S]*?<\/h2>/, '');
function vistaTappa(arg) {
  let [id, ancora] = String(arg).split('/');
  if (ancora && ancora.startsWith('p-') && migra().posti[ancora.slice(2)]) { const n = normSosta({ tappa: id, id: ancora.slice(2) }); location.replace('#tappa/' + n.tappa + '/p-' + n.id); return { titolo: (tappa(n.tappa) || {}).nome || '', html: '' }; }
  if (!tappa(id)) {
    const cand = CONT.tappe.filter((x) => (x.da || []).indexOf(id) >= 0 || x.id === migra().tappe[id]);
    const k = ancora ? ancora.slice(2) : '';
    const ok = cand.find((x) => ancora && ((ancora[0] === 'm' && (x.mangiare || []).some((m) => slug(m.t) === k)) || (ancora[0] === 'v' && x.vedere.some((v) => slug(v.t) === k)) || (ancora[0] === 'p' && postoDa(x.id, k))));
    const nuovo = ok || tappa(migra().tappe[id]);
    if (nuovo) { location.replace('#tappa/' + nuovo.id + (ancora ? '/' + ancora : '')); return { titolo: nuovo.nome, html: '' }; }
  }
  const t = tappa(id); if (!t) return vistaTappe();
  if (AGG && AGG.tappa !== id) AGG = null;
  T_CORRENTE = t;
  const sitT = fotoAperta() ? fotoDi('situazione').filter((v) => (v.dove || []).indexOf(t.id) >= 0) : [], scT = fotoAperta() ? scattiPer(t, '') : [];
  const n = { foto: scT.length, vedere: postiDi(t.id, 'v').length, piatti: (t.mangiare || []).length, mangiare: postiDi(t.id, 'm').length, artigianato: (t.artigianato || []).length };
  // Nelle tappe di passaggio non compaiono le schede vuote (resta quella aperta per aggiungere un posto).
  const schede = SCHEDE_TAPPA.filter(([k]) => (k !== 'foto' || sitT.length || scT.length) && (k !== 'artigianato' || n[k] || (t.negozi || []).length) && (t.notte !== false || k !== 'dormire' || postiDi(t.id, 'd').length || (AGG && AGG.tappa === t.id && AGG.tipo0 === 'd')));
  const sv = schedeTappa()[t.id]; const sch = schede.some(([k]) => k === sv) ? sv : 'info';
  let h = '<div' + stileCitta(t) + '><section class="fascia">' + (t.foto && t.foto.url ? '<img class="foto" crossorigin="anonymous" src="' + esc(t.foto.url) + '" alt="' + esc(t.foto.soggetto || t.nome) + '">' : '') + arco(suColore(t.colore), 210, 'sfondo') + '<div class="scritta"><h2 class="titolone">' + esc(t.nome) + '</h2><p>' + esc(t.quando) + (CONT.calendarioStimato ? ', data stimata' : '') + '</p></div></section>';
  h += '<nav class="schede-tappa" role="tablist" aria-label="Sezioni della tappa">' + schede.map(([k, nm]) => '<button role="tab" data-az="schedaT" data-v="' + k + '" aria-selected="' + (k === sch) + '" class="' + (k === sch ? 'on' : '') + '">' + nm + (n[k] ? '<span>' + n[k] + '</span>' : '') + '</button>').join('') + '</nav>';
  const pannello = (k, html) => '<section class="pan-tappa" role="tabpanel" data-scheda="' + k + '"' + (k === sch ? '' : ' hidden') + '>' + html + '</section>';
  h += pannello('vedere', senzaTitolo(htmlLuoghi(t)));
  const zona = cittaVicina(t);
  h += pannello('piatti', (t.mangiare || []).length ? senzaTitolo(htmlSegni(t, t.mangiare, 'm', 'Cosa mangiare', 'Assaggiato')) : htmlPiattiZona(t, zona));
  h += pannello('mangiare', htmlDoveMangiare(t) + (t.notte === false && zona ? '<p class="tenue" style="margin-top:10px">Altri posti per mangiare nella zona: <a class="link-piatto" href="#tappa/' + esc(zona.id) + '">' + esc(zona.nome) + '</a>.</p>' : ''));
  h += pannello('dormire', senzaTitolo(htmlDoveDormire(t)));
  if (sitT.length || scT.length) {
    let info = '';
    const g0 = giorniDi(t.id)[0], vivo = momentoVivo(t);
    info += '<a class="prossima" id="sez-foto" href="#foto/adesso/' + esc(t.id) + '">' + ICO.bussola + '<div><b>' + (vivo ? 'Cosa fotografare adesso' : 'Consigli per luce e meteo') + '</b><span>' + (vivo ? esc(FASI[vivo.fase]) + (vivo.meteo ? ', ' + esc(METEI[vivo.meteo].toLowerCase()) : '') : 'Scegli il momento e il cielo') + '</span></div></a>';
    if (scT.length) info += '<div class="pannello"><ul class="scatti">' + scT.map((x) => htmlScatto(x, t, g0 && g0.data)).join('') + '</ul></div>';
    h += pannello('foto', info);
  }

  if ((t.artigianato || []).length || (t.negozi || []).length) h += pannello('artigianato', htmlArtigianato(t));
  let info = htmlMeteo(t);
  if (t.w) info += '<p class="wiki-citta">' + linkWiki(t.w, t.w2 ? t.w.it + ':' : '') + (t.w2 ? '<br>' + linkWiki(t.w2, t.w2.it + ':') : '') + '</p>';
  const gg = giorniDi(t.id);
  if (gg.length) info += '<div class="azioni larghe" style="margin-top:14px">' + gg.map((g) => '<a class="chip" href="#itinerari/' + esc(g.data) + '">' + ICO.bussola + 'Programma del ' + esc(fmtBreve.format(dataDa(g.data))) + '</a>').join('') + '</div>';
  if (t.consigli && t.consigli.length) info += '<h2 class="sez">' + arco(t.colore, 18) + 'Consigli pratici</h2><div class="pannello"><ul class="punti">' + t.consigli.map((c) => '<li>' + esc(c) + '</li>').join('') + '</ul></div>';
  info += '<p class="tenue" style="margin-top:8px"><a class="link" href="#consigli">Consigli per tutto il viaggio e numeri utili</a></p>';
  let pie = METEO ? 'Meteo di Open-Meteo, aggiornato il ' + esc(fmtOra.format(new Date(METEO.t))) + '. ' : '';
  if (t.foto && t.foto.url) pie += 'Foto: ' + esc(t.foto.soggetto || '') + ', di ' + esc(t.foto.autore) + ', <a href="' + esc(t.foto.pagina) + '" target="_blank" rel="noopener">' + esc(t.foto.licenza) + ', Wikimedia Commons</a>.';
  if (pie) info += '<p class="pie">' + pie + '</p>';
  h += pannello('info', info);
  h += '</div>';
  return {
    titolo: t.nome, html: h, indietro: '#tappe', dopo(sfondo) {
      montaRicercaMappa(); mostraSchedaAttiva(); montaMappaLuoghi();
      if (ancora && !sfondo && !RIPRISTINO) setTimeout(() => {
        const el = document.getElementById(ancora); if (!el) return;
        const pan = el.closest('[data-scheda]'); if (pan) attivaSchedaTappa(pan.dataset.scheda);
        const d = el.querySelector('details'); if (d) d.open = true;
        el.classList.add('evidenza'); el.scrollIntoView({ block: 'start' }); window.scrollBy(0, -70);
        setTimeout(() => el.classList.remove('evidenza'), 2200);
      }, 30);
      const img = $('.fascia .foto'); if (!img) return;
      const ok = () => img.closest('.fascia').classList.add('con-foto');
      const ko = () => { if (t.foto.url2 && img.src !== t.foto.url2) img.src = t.foto.url2; else img.remove(); };
      img.addEventListener('load', ok); img.addEventListener('error', ko);
      if (img.complete) { if (img.naturalWidth) ok(); else ko(); }
    }
  };
}
function attivaSchedaTappa(k) {
  if (T_CORRENTE) salvaSchedaTappa(T_CORRENTE.id, k);
  document.querySelectorAll('.pan-tappa').forEach((p) => { p.hidden = p.dataset.scheda !== k; });
  document.querySelectorAll('.schede-tappa button').forEach((b) => { const on = b.dataset.v === k; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); });
  mostraSchedaAttiva(); if (k === 'vedere') montaMappaLuoghi();
}
// La barra delle schede scorre in orizzontale: porta in vista quella aperta (Artigianato è l'ultima e può restare fuori).
function mostraSchedaAttiva() {
  const bar = $('.schede-tappa'), b = bar && bar.querySelector('button.on'); if (!b) return;
  const l = b.offsetLeft - 16, r = b.offsetLeft + b.offsetWidth + 16 - bar.clientWidth;
  if (bar.scrollLeft > l) bar.scrollLeft = l; else if (bar.scrollLeft < r) bar.scrollLeft = r;
}
function vistaConsigli() {
  const C = CONT.consigliViaggio || [];
  let h = '<p class="tenue intro-giorno">Valgono per tutte le tappe. I consigli di ogni città sono nella sua pagina, sotto Info.</p>';
  h += '<nav class="indice-cons">' + C.map((c) => '<a href="#consigli/' + esc(c.id) + '">' + esc(c.t) + '</a>').join('') + '</nav>';
  C.forEach((c) => {
    h += '<section class="cons" id="c-' + esc(c.id) + '"><h2 class="sez">' + esc(c.t) + '</h2><div class="pannello' + (c.id === 'emergenze' ? ' emergenze' : '') + '">';
    if (c.intro) h += '<p class="tenue" style="padding-top:12px">' + esc(c.intro) + '</p>';
    if (c.numeri) h += '<ul class="numeri">' + c.numeri.map(([n, d, tel]) => '<li><a href="tel:' + esc(tel) + '"><b>' + esc(n) + '</b><span>' + esc(d) + '</span>' + ICO.telefono + '</a></li>').join('') + '</ul>';
    if (c.punti) h += '<ul class="voci-testo">' + c.punti.map(([t, d]) => '<li><h3>' + esc(t) + '</h3><p>' + esc(d) + '</p></li>').join('') + '</ul>';
    h += '</div></section>';
  });
  h += '<p class="pie">Numeri controllati il 29 novembre 2026 sui siti del governo indiano e della Farnesina. Per la sicurezza aggiornata: viaggiaresicuri.it.</p>';
  return { titolo: 'Consigli', html: h, dopo() { if (rotta.arg) { const el = document.getElementById('c-' + rotta.arg); if (el) { el.scrollIntoView(); window.scrollBy(0, -66); } } } };
}

function vistaListe(arg) {
  const sez = LISTE[arg] ? arg : (LISTE[LS.get('rj.lista', '')] ? LS.get('rj.lista') : 'scadenze');
  LS.set('rj.lista', sez);
  const cfg = LISTE[sez];
  let h = barraListe(sez);
  const tutte = voci(sez);
  if (!tutte.length) {
    h += '<div class="pannello vuoto">' + arco('currentColor', 44) + '<h3>Ancora nessuna voce</h3><p class="tenue">' + (modoSync() ? 'Aggiungine una qui sotto, o attendi la sincronizzazione.' : 'Aggiungi le tue: restano su questo dispositivo.') + '</p></div>';
  } else {
    if (cfg.spunta) { const f = tutte.filter((v) => v.fatto).length; h += '<p class="progresso"><span style="--p:' + Math.round(100 * f / tutte.length) + '%"></span>' + f + ' di ' + tutte.length + ' ' + esc(cfg.spunta) + '</p>'; }
    const gruppi = {};
    tutte.forEach((v) => { const g = v.gruppo || 'Altro'; (gruppi[g] = gruppi[g] || []).push(v); });
    const ordG = Object.keys(gruppi).sort((a, b) => Math.min.apply(null, gruppi[a].map((v) => v.ord || 9999)) - Math.min.apply(null, gruppi[b].map((v) => v.ord || 9999)) || a.localeCompare(b));
    ordG.forEach((g) => {
      h += '<section class="pannello"><h2>' + esc(g) + '</h2><ul class="lista">';
      gruppi[g].sort(perOrdine).forEach((v) => {
        h += '<li class="' + (v.fatto ? 'fatto' : '') + '">';
        if (cfg.spunta) h += '<button class="spunta' + (v.fatto ? ' on' : '') + '" data-az="fatto" data-sez="' + sez + '" data-id="' + esc(v.id) + '" aria-pressed="' + !!v.fatto + '" aria-label="' + esc(cfg.spunta + ': ' + v.titolo) + '"></button>';
        h += '<div class="corpo" data-az="modifica" data-sez="' + sez + '" data-id="' + esc(v.id) + '"><h3>' + esc(v.titolo) + '</h3>';
        if (v.testo) h += '<p>' + testoAParagrafi(v.testo) + '</p>';
        if (v.data) { const gg = giorniTra(oggiIso(), v.data); h += '<div class="meta"><span class="quando-voce' + (gg < 0 && !v.fatto ? ' scaduta' : '') + '">' + esc(fmtBreve.format(dataDa(v.data))) + (v.fatto ? '' : ', ' + esc(quantoManca(v.data))) + '</span></div>'; }
        h += '</div>';
        if (cfg.stati) h += '<button class="stato-voce s-' + slug(v.stato || cfg.stati[0]) + '" data-az="stato" data-sez="' + sez + '" data-id="' + esc(v.id) + '" aria-label="Stato: ' + esc(v.stato || cfg.stati[0]) + '. Tocca per cambiare">' + esc(v.stato || cfg.stati[0]) + '</button>';
        h += '</li>';
      });
      h += '</ul></section>';
    });
  }
  h += '<button class="piu" data-az="nuova" data-sez="' + sez + '">' + ICO.piu + 'Aggiungi una voce</button>';
  return { titolo: 'Liste', html: h };
}
function barraListe(qui) {
  return '<div class="sotto">' + Object.keys(LISTE).map((k) => '<a href="#liste/' + k + '"' + (k === qui ? ' class="qui" aria-current="true"' : '') + '>' + esc(LISTE[k].nome) + '</a>').join('') +
    '<a href="#sim"' + (qui === 'sim' ? ' class="qui" aria-current="true"' : '') + '>Simulatore</a></div>';
}

/* ---------- Simulatore del bagaglio ----------
   Sezione "simulatore", voci di tre tipi:
   - contenitore: titolo, peso (g, a vuoto), volume (L), comp (% di compressione del contenuto), stima,
     rigido (dentro un altro contenitore occupa sempre tutto il suo volume, non solo quello del contenuto)
   - oggetto: titolo, gruppo, peso (g, per pezzo), volume (L, per pezzo), qta, stima, soloCabina, liquidi
   - scenario: titolo, limCabina, limPersonale e limStiva (g; 0 = nessun limite),
     cont { idContenitore: 'cabina' (bagaglio a mano) | 'personale' (oggetto personale) | 'stiva' | 'dentro:<id>' },
     pos { idOggetto: idContenitore | 'addosso' } (un oggetto senza posizione resta a casa). */
function simDi(tipo) { return voci('simulatore').filter((v) => v.tipo === tipo).sort(perOrdine); }
function num(x) { const n = Number(x); return isFinite(n) && n > 0 ? n : 0; }
function qtaDi(o) { return Math.max(1, Math.round(num(o.qta)) || 1); }
function fmtPeso(g) { return g >= 1000 ? (g / 1000).toLocaleString('it-IT', { minimumFractionDigits: 1, maximumFractionDigits: 2 }) + ' kg' : Math.round(g) + ' g'; }
function fmtVol(l) { return l.toLocaleString('it-IT', { maximumFractionDigits: 1 }) + ' L'; }
const NOME_RUOLO = { cabina: 'bagaglio a mano', personale: 'oggetto personale', stiva: 'in stiva' };
const RUOLI = [['cabina', 'Bagaglio a mano', 'limCabina'], ['personale', 'Oggetto personale', 'limPersonale'], ['stiva', 'Stiva', 'limStiva']];
function opzRuoli(sel) { return RUOLI.map((r) => '<option value="' + r[0] + '"' + (sel === r[0] ? ' selected' : '') + '>' + r[1] + '</option>').join(''); }

function calcolaSim(s) {
  const ruoli = s.cont || {}, pos = s.pos || {}, C = {};
  simDi('contenitore').forEach((c) => { if (ruoli[c.id]) C[c.id] = { c, ruolo: ruoli[c.id], ogg: [], figli: [], pesoOgg: 0, volOgg: 0 }; });
  const addosso = { ogg: [], peso: 0 }, casa = { ogg: [], peso: 0 }, avvisi = [];
  simDi('oggetto').forEach((o) => {
    const d = pos[o.id], p = num(o.peso) * qtaDi(o), l = num(o.volume) * qtaDi(o);
    if (d === 'addosso') { addosso.ogg.push(o); addosso.peso += p; }
    else if (C[d]) { C[d].ogg.push(o); C[d].pesoOgg += p; C[d].volOgg += l; }
    else { casa.ogg.push(o); casa.peso += p; }
  });
  // Contenitori uno dentro l'altro: si risale fino al bagaglio vero (cabina o stiva).
  const radice = (x) => { let y = x; for (let i = 0; i < 8; i++) { const m = /^dentro:(.+)$/.exec(y.ruolo); if (!m) return NOME_RUOLO[y.ruolo] ? y : null; y = C[m[1]]; if (!y) return null; } return null; };
  Object.values(C).forEach((x) => {
    x.radice = radice(x);
    const m = /^dentro:(.+)$/.exec(x.ruolo);
    if (m && x.radice && C[m[1]]) C[m[1]].figli.push(x);
    if (!x.radice) avvisi.push('«' + x.c.titolo + '» è dentro un contenitore che non è nel bagaglio: non viene contato.');
  });
  const tot = (x) => {
    if (x.tot) return x.tot;
    let peso = num(x.c.peso) + x.pesoOgg, interno = x.volOgg * (1 - Math.min(90, num(x.c.comp)) / 100);
    x.figli.forEach((f) => { const t = tot(f); peso += t.peso; interno += t.occ; });
    x.tot = { peso, interno, occ: x.c.rigido ? Math.max(num(x.c.volume), interno) : interno };
    return x.tot;
  };
  const somme = { cabina: 0, personale: 0, stiva: 0 };
  const radici = Object.values(C).filter((x) => x.radice === x);
  radici.forEach((x) => { somme[x.ruolo] += tot(x).peso; });
  Object.values(C).forEach((x) => {
    if (!x.radice) return;
    const t = tot(x);
    if (num(x.c.volume) && t.interno > num(x.c.volume)) avvisi.push('«' + x.c.titolo + '» è troppo pieno: ' + fmtVol(t.interno) + ' in ' + fmtVol(num(x.c.volume)) + '.');
    x.ogg.forEach((o) => {
      if (o.soloCabina && x.radice.ruolo === 'stiva') avvisi.push('«' + o.titolo + '» non può andare in stiva (batterie al litio): spostalo nel bagaglio a mano, nell\'oggetto personale o addosso.');
      if (o.liquidi && x.radice.ruolo !== 'stiva') avvisi.push('«' + o.titolo + '» è in cabina: liquidi solo in flaconi da 100 ml, in una busta trasparente da 1 litro.');
    });
  });
  RUOLI.slice().reverse().forEach((r) => {
    const lim = num(s[r[2]]), n = radici.filter((x) => x.ruolo === r[0]).length;
    if (n > 1 && r[0] !== 'stiva') avvisi.unshift('Ci sono ' + n + ' contenitori come «' + r[1].toLowerCase() + '»: di solito ne è ammesso uno solo.');
    if (lim && somme[r[0]] > lim) avvisi.unshift(r[1] + ' oltre il limite di ' + fmtPeso(lim) + ' (' + fmtPeso(somme[r[0]]) + ').');
  });
  return { C, radici, addosso, casa, somme, avvisi, tot };
}

function barraSim(etichetta, val, lim, fmt) {
  const p = lim ? Math.min(100, val / lim * 100) : 0, oltre = lim && val > lim;
  return '<div class="sim-barra' + (oltre ? ' oltre' : '') + '"><div class="sim-et"><span>' + esc(etichetta) + '</span><b>' + esc(fmt(val)) + (lim ? ' di ' + esc(fmt(lim)) : '') + '</b></div>' +
    (lim ? '<span class="sim-trac"><i style="width:' + p.toFixed(1) + '%"></i></span>' : '') + '</div>';
}
// Una barra per ruolo, solo se il ruolo è usato nello scenario o ha un limite.
function barreRuoli(s, R) {
  return RUOLI.filter((r) => R.radici.some((x) => x.ruolo === r[0]) || num(s[r[2]])).map((r) => barraSim(r[1], R.somme[r[0]], num(s[r[2]]), fmtPeso)).join('');
}
function rigaOggetto(s, o, dest) {
  const q = qtaDi(o), p = num(o.peso) * q, l = num(o.volume) * q;
  let opz = '<option value="casa"' + (dest === 'casa' ? ' selected' : '') + '>A casa</option><option value="addosso"' + (dest === 'addosso' ? ' selected' : '') + '>Addosso</option>';
  simDi('contenitore').forEach((c) => { if ((s.cont || {})[c.id]) opz += '<option value="' + esc(c.id) + '"' + (dest === c.id ? ' selected' : '') + '>' + esc(c.titolo) + '</option>'; });
  return '<li><div class="corpo" data-az="simMod" data-tipo="oggetto" data-id="' + esc(o.id) + '"><h3>' + esc(o.titolo) + (q > 1 ? ' <span class="tenue">×' + q + '</span>' : '') + '</h3>' +
    '<p>' + fmtPeso(p) + ' · ' + fmtVol(l) + (o.stima ? ' <span class="stima">stima</span>' : '') + '</p></div>' +
    '<select class="sim-dove" data-simpos="' + esc(s.id) + '|' + esc(o.id) + '" aria-label="Dove va: ' + esc(o.titolo) + '">' + opz + '</select></li>';
}
function htmlContenitore(s, R, x) {
  const t = R.tot(x), cap = num(x.c.volume);
  const altri = simDi('contenitore').filter((c) => c.id !== x.c.id && (s.cont || {})[c.id]);
  let opz = '<option value="fuori">Togli dallo scenario</option>' + opzRuoli(x.ruolo);
  altri.forEach((c) => { opz += '<option value="dentro:' + esc(c.id) + '"' + (x.ruolo === 'dentro:' + c.id ? ' selected' : '') + '>Dentro: ' + esc(c.titolo) + '</option>'; });
  let h = '<section class="pannello sim-cont' + (x.radice === x ? '' : ' interno') + '"><div class="sim-testa"><h2 data-az="simMod" data-tipo="contenitore" data-id="' + esc(x.c.id) + '">' + esc(x.c.titolo) + (x.c.stima ? ' <span class="stima">stima</span>' : '') + '</h2>' +
    '<select class="sim-dove" data-simruolo="' + esc(s.id) + '|' + esc(x.c.id) + '" aria-label="Dove sta: ' + esc(x.c.titolo) + '">' + opz + '</select></div>';
  h += barraSim('Peso' + (num(x.c.peso) ? ' (vuoto ' + fmtPeso(num(x.c.peso)) + ')' : ''), t.peso, 0, fmtPeso);
  h += barraSim('Volume' + (num(x.c.comp) ? ' (compressione ' + num(x.c.comp) + '%)' : ''), t.interno, cap, fmtVol);
  if (x.ogg.length) h += '<ul class="lista">' + x.ogg.map((o) => rigaOggetto(s, o, x.c.id)).join('') + '</ul>';
  else if (!x.figli.length) h += '<p class="tenue sim-vuoto">Vuoto: sposta qui gli oggetti con il menu accanto a ciascuno.</p>';
  x.figli.forEach((f) => { h += htmlContenitore(s, R, f); });
  return h + '</section>';
}

function vistaSim(arg) {
  if (arg === 'catalogo') return vistaSimCatalogo();
  const s = arg ? voce('simulatore', arg) : null;
  if (s && s.tipo === 'scenario') return vistaScenario(s);
  let h = barraListe('sim');
  h += '<p class="tenue sim-intro">Prova combinazioni di zaini e contenuto: pesi e volumi si sommano da soli. Gli oggetti e i contenitori sono gli stessi per tutti gli scenari.</p>';
  const sc = simDi('scenario');
  if (!sc.length) h += '<div class="pannello vuoto">' + arco('currentColor', 44) + '<h3>Ancora nessuno scenario</h3><p class="tenue">Creane uno qui sotto' + (modoSync() ? ', o attendi la sincronizzazione.' : '.') + '</p></div>';
  sc.forEach((s) => {
    const R = calcolaSim(s);
    const nomi = R.radici.map((x) => x.c.titolo + ' ' + NOME_RUOLO[x.ruolo]).join(' + ') || 'Nessun bagaglio';
    h += '<a class="pannello pieno sim-scen" href="#sim/' + esc(s.id) + '"><h3>' + esc(s.titolo) + '</h3><p class="tenue">' + esc(nomi) + '</p>' +
      barreRuoli(s, R) +
      (R.avvisi.length ? '<p class="err">' + R.avvisi.length + (R.avvisi.length === 1 ? ' avviso' : ' avvisi') + '</p>' : '') + '</a>';
  });
  h += '<div class="azioni larghe"><button class="btn" data-az="simNuovo" data-tipo="scenario">Nuovo scenario</button><a class="btn chiaro" href="#sim/catalogo">Oggetti e contenitori</a></div>';
  return { titolo: 'Simulatore', html: h };
}

function vistaScenario(s) {
  const R = calcolaSim(s);
  let h = barraListe('sim');
  h += '<section class="pannello pieno"><div class="sim-testa"><h2 class="sim-tit" data-az="simMod" data-tipo="scenario" data-id="' + esc(s.id) + '">' + esc(s.titolo) + '</h2><button class="btn chiaro piccolo" data-az="simDuplica" data-id="' + esc(s.id) + '">Duplica</button></div>';
  h += barreRuoli(s, R) + barraSim('Addosso (non pesato)', R.addosso.peso, 0, fmtPeso);
  if (R.avvisi.length) h += '<ul class="sim-avvisi">' + R.avvisi.map((a) => '<li>' + esc(a) + '</li>').join('') + '</ul>';
  if (s.testo) h += '<p class="tenue">' + testoAParagrafi(s.testo) + '</p>';
  h += '<p class="tenue sim-nota">Tocca il nome dello scenario per cambiare nome e limiti, il nome di un contenitore o di un oggetto per i suoi pesi.</p></section>';
  RUOLI.forEach((r) => R.radici.filter((x) => x.ruolo === r[0]).forEach((x) => { h += htmlContenitore(s, R, x); }));
  h += '<section class="pannello"><h2>Addosso</h2>' + (R.addosso.ogg.length ? '<ul class="lista">' + R.addosso.ogg.map((o) => rigaOggetto(s, o, 'addosso')).join('') + '</ul>' : '<p class="tenue sim-vuoto">Niente: quello che indossi in viaggio va qui e non pesa sul bagaglio.</p>') + '</section>';
  h += '<details class="pannello sim-casa"' + (R.casa.ogg.length && R.casa.ogg.length < 6 ? ' open' : '') + '><summary><h2>A casa <span class="tenue">(' + R.casa.ogg.length + ')</span></h2></summary>' +
    (R.casa.ogg.length ? '<ul class="lista">' + R.casa.ogg.map((o) => rigaOggetto(s, o, 'casa')).join('') + '</ul>' : '<p class="tenue sim-vuoto">Tutti gli oggetti sono nel bagaglio o addosso.</p>') + '</details>';
  const fuori = simDi('contenitore').filter((c) => !(s.cont || {})[c.id]);
  if (fuori.length) {
    h += '<section class="pannello"><h2>Altri contenitori</h2><ul class="lista">' + fuori.map((c) => '<li><div class="corpo" data-az="simMod" data-tipo="contenitore" data-id="' + esc(c.id) + '"><h3>' + esc(c.titolo) + '</h3><p>' + fmtPeso(num(c.peso)) + ' · ' + fmtVol(num(c.volume)) + '</p></div>' +
      '<select class="sim-dove" data-simruolo="' + esc(s.id) + '|' + esc(c.id) + '" aria-label="Aggiungi: ' + esc(c.titolo) + '"><option value="fuori" selected>Non usato</option>' + opzRuoli('') +
      simDi('contenitore').filter((d) => d.id !== c.id && (s.cont || {})[d.id]).map((d) => '<option value="dentro:' + esc(d.id) + '">Dentro: ' + esc(d.titolo) + '</option>').join('') + '</select></li>').join('') + '</ul></section>';
  }
  h += '<div class="azioni larghe"><button class="btn chiaro" data-az="simNuovo" data-tipo="oggetto">Nuovo oggetto</button><button class="btn chiaro" data-az="simNuovo" data-tipo="contenitore">Nuovo contenitore</button></div>';
  return { titolo: 'Simulatore', html: h, indietro: '#sim' };
}

function vistaSimCatalogo() {
  let h = barraListe('sim');
  const cont = simDi('contenitore');
  h += '<section class="pannello"><h2>Contenitori</h2>' + (cont.length ? '<ul class="lista">' + cont.map((c) => '<li><div class="corpo" data-az="simMod" data-tipo="contenitore" data-id="' + esc(c.id) + '"><h3>' + esc(c.titolo) + '</h3><p>' + fmtPeso(num(c.peso)) + ' a vuoto · ' + fmtVol(num(c.volume)) + (num(c.comp) ? ' · compressione ' + num(c.comp) + '%' : '') + (c.rigido ? ' · rigido' : '') + (c.stima ? ' <span class="stima">stima</span>' : '') + '</p></div></li>').join('') + '</ul>' : '<p class="tenue sim-vuoto">Nessuno.</p>') + '</section>';
  const gruppi = {};
  simDi('oggetto').forEach((o) => { (gruppi[o.gruppo || 'Altro'] = gruppi[o.gruppo || 'Altro'] || []).push(o); });
  Object.keys(gruppi).forEach((g) => {
    h += '<section class="pannello"><h2>' + esc(g) + '</h2><ul class="lista">' + gruppi[g].map((o) => '<li><div class="corpo" data-az="simMod" data-tipo="oggetto" data-id="' + esc(o.id) + '"><h3>' + esc(o.titolo) + (qtaDi(o) > 1 ? ' <span class="tenue">×' + qtaDi(o) + '</span>' : '') + '</h3><p>' + fmtPeso(num(o.peso)) + ' · ' + fmtVol(num(o.volume)) + (qtaDi(o) > 1 ? ' a pezzo' : '') + (o.stima ? ' <span class="stima">stima</span>' : '') + (o.soloCabina ? ' · solo cabina' : '') + (o.liquidi ? ' · liquidi' : '') + '</p></div></li>').join('') + '</ul></section>';
  });
  h += '<div class="azioni larghe"><button class="btn" data-az="simNuovo" data-tipo="oggetto">Nuovo oggetto</button><button class="btn chiaro" data-az="simNuovo" data-tipo="contenitore">Nuovo contenitore</button></div>';
  return { titolo: 'Oggetti e contenitori', html: h, indietro: '#sim' };
}

function apriSim(tipo, id) {
  const v = id ? voce('simulatore', id) : null;
  const casella = (n, t, on) => '<label class="sim-check"><input type="checkbox" name="' + n + '"' + (on ? ' checked' : '') + '> ' + esc(t) + '</label>';
  const numero = (n, t, val, passo) => '<label>' + esc(t) + '<input type="number" inputmode="decimal" min="0" step="' + (passo || 1) + '" name="' + n + '" value="' + (val === '' || val == null ? '' : esc(val)) + '"></label>';
  const nomi = { oggetto: 'oggetto', contenitore: 'contenitore', scenario: 'scenario' };
  let h = '<h2>' + (v ? 'Modifica ' : 'Nuovo ') + nomi[tipo] + '</h2><label>Nome<input name="titolo" required value="' + esc(v ? v.titolo : '') + '"></label>';
  if (tipo === 'oggetto') {
    const gruppi = Array.from(new Set(simDi('oggetto').map((x) => x.gruppo).filter(Boolean)));
    h += '<label>Gruppo<input name="gruppo" list="simGruppi" value="' + esc(v ? v.gruppo || '' : '') + '"><datalist id="simGruppi">' + gruppi.map((g) => '<option value="' + esc(g) + '">').join('') + '</datalist></label>' +
      '<div class="sim-tre">' + numero('peso', 'Peso (g, a pezzo)', v ? v.peso : '') + numero('volume', 'Volume (L, a pezzo)', v ? v.volume : '', 0.1) + numero('qta', 'Quanti', v ? qtaDi(v) : 1) + '</div>' +
      casella('stima', 'Peso o volume stimati: da misurare', v ? v.stima : true) + casella('soloCabina', 'Solo in cabina (batterie al litio)', v && v.soloCabina) + casella('liquidi', 'Contiene liquidi', v && v.liquidi);
  } else if (tipo === 'contenitore') {
    h += '<div class="sim-tre">' + numero('peso', 'Peso a vuoto (g)', v ? v.peso : '') + numero('volume', 'Capienza (L)', v ? v.volume : '', 0.5) + numero('comp', 'Compressione (%)', v ? v.comp || 0 : 0) + '</div>' +
      '<p class="tenue">La compressione riduce lo spazio occupato dal contenuto: 0 per zaini e cubi normali, 20–40 per le sacche di compressione.</p>' + casella('rigido', 'Rigido: dentro un altro contenitore occupa sempre tutta la sua capienza', v && v.rigido) + casella('stima', 'Peso o capienza stimati: da misurare', v ? v.stima : true);
  } else {
    const kg = (k, d) => (v ? (v[k] ? v[k] / 1000 : '') : d);
    h += '<div class="sim-tre">' + numero('limCabina', 'Bagaglio a mano (kg)', kg('limCabina', 8), 0.5) + numero('limPersonale', 'Oggetto personale (kg)', kg('limPersonale', ''), 0.5) + numero('limStiva', 'Stiva (kg)', kg('limStiva', 23), 0.5) + '</div>' +
      '<p class="tenue">Limiti da verificare quando si conosce la compagnia aerea. Lascia vuoto per nessun limite.</p>';
  }
  h += '<label>Note<textarea name="testo" rows="2">' + esc(v ? v.testo || '' : '') + '</textarea></label>';
  h += '<div class="azioni larghe"><button class="btn" value="salva">Salva</button><button class="btn chiaro" value="annulla" formnovalidate>Annulla</button>' + (v ? '<button class="btn pericolo" type="button" id="btnElimina">Elimina</button>' : '') + '</div>';
  const f = $('#dlgForm'); f.innerHTML = h; f.dataset.sez = 'simulatore'; f.dataset.id = id || ''; f.dataset.sim = tipo;
  const be = $('#btnElimina');
  if (be) be.addEventListener('click', () => {
    if (be.dataset.conferma) { elimina('simulatore', id); if (tipo === 'scenario') { history.replaceState(null, '', '#sim'); leggiRotta(); } $('#dlg').close('eliminata'); }
    else { be.dataset.conferma = '1'; be.textContent = 'Conferma: elimina'; }
  });
  $('#dlg').returnValue = '';
  $('#dlg').showModal();
}
function salvaSim(f) {
  const fd = new FormData(f), tipo = f.dataset.sim, nuovo = !f.dataset.id, id = f.dataset.id || nuovoId();
  const n = (k) => { const x = String(fd.get(k) || '').replace(',', '.'); return x === '' ? 0 : Math.max(0, Number(x) || 0); };
  const campi = { tipo, titolo: String(fd.get('titolo') || '').trim(), testo: String(fd.get('testo') || '').trim() };
  if (!campi.titolo) return;
  if (tipo === 'oggetto') Object.assign(campi, { gruppo: String(fd.get('gruppo') || '').trim(), peso: n('peso'), volume: n('volume'), qta: Math.max(1, Math.round(n('qta')) || 1), stima: fd.has('stima'), soloCabina: fd.has('soloCabina'), liquidi: fd.has('liquidi') });
  else if (tipo === 'contenitore') Object.assign(campi, { peso: n('peso'), volume: n('volume'), comp: Math.min(90, n('comp')), rigido: fd.has('rigido'), stima: fd.has('stima') });
  else Object.assign(campi, { limCabina: Math.round(n('limCabina') * 1000), limPersonale: Math.round(n('limPersonale') * 1000), limStiva: Math.round(n('limStiva') * 1000) });
  if (nuovo) { campi.ord = 5000 + simDi(tipo).length; if (tipo === 'scenario') Object.assign(campi, { cont: {}, pos: {} }); }
  scrivi('simulatore', id, campi);
  if (nuovo && tipo === 'scenario') { history.replaceState(null, '', '#sim/' + id); leggiRotta(); }
}

/* ---------- Fotografia ---------- */
/* ---------- Consiglio del momento: dalla luce (alba e tramonto della tappa) e dal meteo, la situazione adatta ----------
   Le situazioni hanno fasi (alba, oro, giorno, mezzogiorno, blu, notte), meteo (sereno, coperto, foschia; vuoto = qualunque),
   prio (più basso = prima) e solo (tappe in cui ha senso). Gli scatti (tipo "scatto") sono legati a una tappa e a una fase. */
const FASI = { alba: 'Alba', oro: 'Ora d\'oro', giorno: 'Giorno', mezzogiorno: 'Mezzogiorno', blu: 'Ora blu', notte: 'Notte' };
const METEI = { sereno: 'Sereno', coperto: 'Coperto', foschia: 'Foschia o nebbia' };
let MOM = { tappa: '', fase: '', meteo: '' };   // scelte a mano nella vista "Adesso"
function minuti(hm) { const p = String(hm).split(':'); return +p[0] * 60 + +p[1]; }
function hm(m) { m = ((Math.round(m) % 1440) + 1440) % 1440; return Math.floor(m / 60) + ':' + String(m % 60).padStart(2, '0'); }
function oraIndia() { const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date()); return minuti(p); }
function isoIndia() { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()); }
// Finestre di luce di un giorno in una tappa, in minuti (ora indiana).
function finestre(t, iso) {
  const a = sole(iso, t.lat, t.lon, true), s = sole(iso, t.lat, t.lon, false); if (!a || !s) return null;
  const A = minuti(a), S = minuti(s);
  return { alba: [A - 35, A + 15], oro1: [A + 15, A + 75], oro2: [S - 75, S], blu: [S, S + 35], mezzo: [690, 900], A, S };
}
function faseDa(t, iso, m) {
  const f = finestre(t, iso); if (!f) return 'giorno';
  if (m < f.alba[0] || m >= f.blu[1]) return 'notte';
  if (m < f.alba[1]) return 'alba';
  if (m < f.oro1[1] || m >= f.oro2[0] && m < f.S) return 'oro';
  if (m >= f.S) return 'blu';
  if (m >= f.mezzo[0] && m < f.mezzo[1]) return 'mezzogiorno';
  return 'giorno';
}
function meteoDa(c, aqi) {
  if (c === 45 || c === 48 || (aqi != null && aqi >= 150)) return 'foschia';
  if (c != null && c >= 3) return 'coperto';
  return 'sereno';
}
// Tappa di oggi durante il viaggio (la prima del giorno), altrimenti nessuna.
function tappaDiOggi() { return tappaDelGiorno(CONT.giorni.find((x) => x.data === isoIndia())); }
// Stato "adesso" per una tappa: dal vivo se oggi siamo lì, altrimenti null.
function momentoVivo(t) {
  const oggi = tappaDiOggi(); if (!oggi || oggi.id !== t.id) return null;
  const m = oraIndia(), fase = faseDa(t, isoIndia(), m), x = METEO && METEO.per[t.id], fresco = METEO && Date.now() - METEO.t < 3 * 3600e3;
  const meteo = x && x.ora && fresco ? meteoDa(x.ora.c, x.aria && x.aria.aqi) : '';
  return { fase, meteo, m };
}
function situazioniPer(t, fase, meteo) {
  return fotoDi('situazione').filter((v) => (v.fasi || []).indexOf(fase) >= 0 && (!(v.meteo || []).length || !meteo || v.meteo.indexOf(meteo) >= 0) && (!v.solo || v.solo.indexOf(t.id) >= 0))
    .sort((a, b) => (((a.dove || []).indexOf(t.id) < 0) - ((b.dove || []).indexOf(t.id) < 0)) || (a.prio || 99) - (b.prio || 99));
}
const VICINE = { alba: ['alba', 'oro'], oro: ['oro', 'alba'], giorno: ['giorno', 'mezzogiorno'], mezzogiorno: ['mezzogiorno', 'giorno'], blu: ['blu', 'notte'], notte: ['notte', 'blu'] };
function scattiPer(t, fase) { const v = VICINE[fase] || [fase]; return fotoDi('scatto').filter((s) => s.tappa === t.id && (!fase || v.indexOf(s.fase) >= 0)).sort((a, b) => v.indexOf(a.fase) - v.indexOf(b.fase) || perOrdine(a, b)); }
// Testo con gli orari di una fase in un giorno, per esempio "16:41–17:56 (e 7:30–8:30)".
function orariFase(t, iso, fase) {
  const f = finestre(t, iso); if (!f) return '';
  const r = (x) => hm(x[0]) + '–' + hm(x[1]);
  return { alba: r(f.alba), oro: r(f.oro1) + ' e ' + r(f.oro2), blu: r(f.blu), mezzogiorno: r(f.mezzo), giorno: hm(f.oro1[1]) + '–' + hm(f.oro2[0]), notte: 'dalle ' + hm(f.blu[1]) }[fase] || '';
}
function htmlSituazioneBreve(v, prima) {
  const r = v.ricetta && ricettaPerChiave(v.ricetta);
  let h = '<article class="consiglio' + (prima ? ' primo' : '') + '"><h3><a href="#foto/s/' + esc(v.id) + '">' + esc(v.titolo) + '</a></h3><p>' + esc(v.perche || '') + '</p>';
  if (prima && proprietario()) {
    h += '<ul class="imp corta">' + (v.imp || []).slice(0, 3).map((x) => '<li><span class="k">' + esc(x[0]) + '</span><span class="v">' + esc(x[1]) + '</span><span class="w">' + esc(x[2]) + '</span></li>').join('') + '</ul>';
    if (r) h += '<p class="tenue">Ricetta: <span class="slot">' + esc(r.slot) + '</span>' + esc(r.titolo) + '</p>';
  }
  return h + '<p class="comandi"><a class="link-btn" href="#foto/s/' + esc(v.id) + '">Scheda completa</a></p></article>';
}
function htmlScatto(s, t, iso, versoTappa) {
  const sit = !versoTappa && s.sit && fotoVoce(s.sit);
  return '<li><h3>' + esc(s.titolo) + '</h3><p class="tenue">' + esc(FASI[s.fase] || '') + (iso ? ', ' + esc(orariFase(t, iso, s.fase)) : '') + ' · ' + esc(s.dove || '') + '</p><p>' + esc(s.consiglio || '') + '</p>' +
    (sit ? '<p class="comandi"><a class="link-btn" href="#foto/s/' + esc(sit.id) + '">' + esc(sit.titolo) + '</a></p>' : versoTappa ? '<p class="comandi"><a class="link-btn" href="#tappa/' + esc(t.id) + '/sez-foto">Foto a ' + esc(t.nome) + '</a></p>' : '') + '</li>';
}
// Automatico: ora indiana di adesso e meteo attuale della tappa scelta (anche prima del viaggio).
function momentoAuto(t) {
  const m = oraIndia(), x = METEO && METEO.per[t.id], fresco = METEO && Date.now() - METEO.t < 3 * 3600e3;
  return { fase: faseDa(t, isoIndia(), m), meteo: x && x.ora && fresco ? meteoDa(x.ora.c, x.aria && x.aria.aqi) : '', m };
}
function vistaAdesso(arg) {
  const t = tappa(arg) || tappa(MOM.tappa) || tappaDiOggi() || CONT.tappe[0];
  MOM.tappa = t.id;
  const au = momentoAuto(t), autoF = !MOM.fase, autoM = !MOM.meteo;
  const fase = autoF ? au.fase : MOM.fase, meteo = autoM ? (au.meteo || 'sereno') : MOM.meteo;
  const oggiLi = !!(tappaDiOggi() && tappaDiOggi().id === t.id), gg = giorniDi(t.id), iso = oggiLi || !gg.length ? isoIndia() : gg[0].data;
  const pill = (az, k, n, on) => '<button class="pill' + (on ? ' on' : '') + '" data-az="' + az + '" data-v="' + k + '" aria-pressed="' + on + '">' + n + '</button>';
  let h = '<label>Dove<select id="momTappa">' + CONT.tappe.map((x) => '<option value="' + esc(x.id) + '"' + (x.id === t.id ? ' selected' : '') + '>' + esc(x.nome) + '</option>').join('') + '</select></label>';
  h += '<p class="k-mom">Luce</p><div class="pill-riga">' + pill('momFase', '', 'Automatica', autoF) + Object.keys(FASI).map((k) => pill('momFase', k, FASI[k], !autoF && k === fase)).join('') + '</div>';
  h += '<p class="k-mom">Cielo</p><div class="pill-riga">' + pill('momMeteo', '', 'Automatico', autoM) + Object.keys(METEI).map((k) => pill('momMeteo', k, METEI[k], !autoM && k === meteo)).join('') + '</div>';
  const righe = [];
  if (autoF) righe.push('A ' + esc(t.nome) + ' sono le ' + hm(au.m) + ': ' + esc(FASI[au.fase].toLowerCase()));
  if (autoM) righe.push(au.meteo ? 'cielo ' + esc(METEI[au.meteo].toLowerCase()) + ' secondo il meteo di adesso' : 'meteo attuale non disponibile, considero sereno');
  if (righe.length) h += '<p class="tenue mom-vivo">' + righe.join('; ') + '.</p>';
  if (!autoF) h += '<p class="tenue mom-vivo">' + esc(FASI[fase]) + ' a ' + esc(t.nome) + (iso === isoIndia() ? ' oggi' : ' il ' + esc(fmtBreve.format(dataDa(iso)))) + ': ' + esc(orariFase(t, iso, fase)) + ', ora indiana.</p>';
  const sit = situazioniPer(t, fase, meteo);
  h += '<h2 class="sez">Cosa fotografare e come</h2>';
  h += sit.length ? sit.slice(0, 3).map((v, i) => htmlSituazioneBreve(v, i === 0)).join('') : '<div class="pannello"><p class="tenue">Con questa luce conviene aspettare: guarda gli orari dei momenti buoni qui sotto.</p></div>';
  const sc = scattiPer(t, fase);
  if (sc.length) h += '<h2 class="sez">Scatti da fare a ' + esc(t.nome) + '</h2><div class="pannello"><ul class="scatti">' + sc.map((s) => htmlScatto(s, t, iso)).join('') + '</ul></div>';
  const f = finestre(t, iso);
  if (f) h += '<h2 class="sez">Momenti buoni' + (iso === isoIndia() ? ' oggi' : ' il ' + esc(fmtBreve.format(dataDa(iso)))) + '</h2><div class="pannello"><dl class="coppie"><dt>Alba</dt><dd>' + hm(f.A) + ' (luce blu da ' + hm(f.alba[0]) + ')</dd><dt>Ora d\'oro</dt><dd>' + hm(f.oro1[0]) + '–' + hm(f.oro1[1]) + ' e ' + hm(f.oro2[0]) + '–' + hm(f.S) + '</dd><dt>Tramonto</dt><dd>' + hm(f.S) + '</dd><dt>Ora blu</dt><dd>' + hm(f.blu[0]) + '–' + hm(f.blu[1]) + '</dd></dl><p class="tenue">Orari calcolati sul telefono, ora indiana: approssimati di qualche minuto.</p></div>';
  return h;
}
async function azioneMomento(az, el) {
  if (az === 'momFase') { MOM.fase = el.dataset.v; disegna(); return true; }
  if (az === 'momMeteo') { MOM.meteo = el.dataset.v; disegna(); return true; }
  return false;
}
document.addEventListener('change', (e) => { if (e.target.id === 'momTappa') location.hash = '#foto/adesso/' + e.target.value; });
// In automatico la vista si aggiorna da sola ogni minuto (cambio di luce) e chiede il meteo se è vecchio.
setInterval(() => { if (rotta.nome === 'foto' && /^adesso/.test(rotta.arg || LS.get('rj.foto', '')) && (!MOM.fase || !MOM.meteo) && document.visibilityState === 'visible') { aggiornaMeteo(false); disegnaSePossibile(); } }, 60000);

// Fotografia: consigli generici per tutti in tappe.json ("fotografia"); il file privato foto.json aggiunge, solo per il proprietario,
// le parti X100VI (imp, ricetta, extra), le note, le ricette, le schede della fotocamera e i trucchi specifici.
function fotoTutte() {
  const m = {};
  (CONT.fotografia || []).forEach((v) => { m[v.id] = Object.assign({}, v); });
  if (proprietario()) voci('foto').forEach((v) => {
    if (!v.tipo && !m[v.id]) return;
    m[v.id] = m[v.id] ? Object.assign(m[v.id], { imp: v.imp, ricetta: v.ricetta, extra: v.extra, testo: v.testo, fatto: v.fatto }) : v;
  });
  return Object.values(m);
}
function fotoVoce(id) { return fotoTutte().find((v) => v.id === id) || null; }
function fotoDi(tipo) { return fotoTutte().filter((v) => v.tipo === tipo).sort(perOrdine); }
function fotoAttiva() { return true; } // 10/12: Fotografia per tutti, senza interruttore
function fotoAperta() { return proprietario() || fotoAttiva(); }
function ricettaPerChiave(k) { return !proprietario() ? null : voci('foto').find((v) => v.tipo === 'ricetta' && v.chiave === k); }
function htmlNote(v) {
  return '<h2 class="sez">Le mie note</h2><textarea data-campo="foto|' + esc(v.id) + '" rows="3" placeholder="Cosa ha funzionato, cosa cambierei">' + esc(v.testo || '') + '</textarea>';
}
function vistaFoto(arg) {
  const prop = proprietario();
  if (!fotoAperta()) return { titolo: 'Fotografia', html: '<div class="pannello vuoto">' + arco('currentColor', 44) + '<h3>Sezione personale</h3><p class="tenue">Qui compaiono le schede di fotografia quando la sincronizzazione è attiva.</p></div>' };
  if (arg.indexOf('s/') === 0) {
    const v = fotoVoce(arg.slice(2)); if (!v || v.tipo !== 'situazione') return vistaFoto('situazioni');
    const r = v.ricetta && ricettaPerChiave(v.ricetta);
    let h = '<h2 class="titolone">' + esc(v.titolo) + '</h2><p class="tenue">' + esc(v.sotto || '') + '</p><p class="intro-foto">' + esc(v.perche || '') + '</p>';
    if ((v.fasi || []).length) h += '<p class="tenue">Rende con: ' + esc(v.fasi.map((k) => FASI[k]).filter(Boolean).join(', ').toLowerCase()) + ((v.meteo || []).length ? '; cielo ' + esc(v.meteo.map((k) => METEI[k]).join(' o ').toLowerCase()) : '') + '.</p>';
    if (prop && (v.imp || []).length) h += '<h2 class="sez">Impostazioni X100VI</h2><div class="pannello"><ul class="imp">' + (v.imp || []).map((x) => '<li><span class="k">' + esc(x[0]) + '</span><span class="v">' + esc(x[1]) + '</span><span class="w">' + esc(x[2]) + '</span>' + (x[3] ? '<details class="perche"><summary>Perché</summary><p>' + esc(x[3]) + '</p></details>' : '') + '</li>').join('') + '</ul></div>';
    if (r) h += '<div class="pannello rimandi"><a href="#foto/r/' + esc(r.id) + '"><div><span class="k piccolo">Ricetta consigliata</span><h3><span class="slot">' + esc(r.slot) + '</span>' + esc(r.titolo) + '</h3></div>' + ICO.freccia + '</a></div>';
    h += '<h2 class="sez">Consigli</h2><div class="pannello"><ul class="consigli">' + (v.passi || []).map((x) => '<li><p>' + esc(x[0]) + '</p><p class="w">' + esc(x[1]) + '</p></li>').join('') + '</ul></div>';
    const sc = fotoDi('scatto').filter((x) => x.sit === v.id);
    if (sc.length) h += '<h2 class="sez">Dove farla</h2><div class="pannello"><ul class="scatti">' + sc.map((x) => { const tt = tappa(x.tappa); const g = tt && giorniDi(tt.id)[0]; return tt ? htmlScatto(Object.assign({}, x, { titolo: tt.nome + ': ' + x.titolo }), tt, g && g.data, true) : ''; }).join('') + '</ul></div>';
    if ((v.errori || []).length) h += '<h2 class="sez">Errori tipici</h2><div class="pannello"><ul class="errori">' + v.errori.map((x) => '<li>' + esc(x) + '</li>').join('') + '</ul></div>';
    const dove = (v.dove || []).map(tappa).filter(Boolean);
    if (dove.length) h += '<h2 class="sez">Dove</h2><div class="azioni">' + dove.map((t) => '<a class="chip citta" href="#tappa/' + esc(t.id) + '"' + stileCitta(t) + '>' + esc(t.nome) + '</a>').join('') + '</div>';
    if (prop && (v.extra || []).length) h += '<h2 class="sez">Sulla X100VI</h2><div class="pannello"><ul class="punti">' + v.extra.map((x) => '<li>' + esc(x) + '</li>').join('') + '</ul></div>';
    if (prop) h += htmlNote(v);
    return { titolo: 'Situazione', html: h, indietro: '#foto/situazioni' };
  }
  if (arg.indexOf('r/') === 0) {
    const v = prop && voce('foto', arg.slice(2)); if (!v || v.tipo !== 'ricetta') return vistaFoto(prop ? 'ricette' : 'situazioni');
    let h = '<h2 class="titolone"><span class="slot">' + esc(v.slot) + '</span>' + esc(v.titolo) + '</h2><p class="tenue">Simulazione ' + esc(v.sim) + '</p><p class="intro-foto">' + esc(v.quando || '') + '</p>';
    h += '<div class="pannello"><ul class="voci-testo"><li><h3>Quando rende</h3><p>' + esc(v.generale || '') + '</p></li><li><h3>Attenzione</h3><p>' + esc(v.nota || '') + '</p></li></ul></div>';
    h += '<h2 class="sez">Impostazioni</h2><div class="pannello"><dl class="coppie"><dt>Simulazione</dt><dd>' + esc(v.sim) + '</dd>' + Object.keys(v.s || {}).map((k) => '<dt>' + esc(k) + '</dt><dd>' + esc(v.s[k]) + '</dd>').join('') + '</dl></div>';
    const usi = fotoDi('situazione').filter((s) => s.ricetta === v.chiave);
    if (usi.length) h += '<h2 class="sez">Situazioni</h2><div class="pannello rimandi">' + usi.map((s) => '<a href="#foto/s/' + esc(s.id) + '"><h3>' + esc(s.titolo) + '</h3>' + ICO.freccia + '</a>').join('') + '</div>';
    h += htmlNote(v);
    if (v.url) h += '<p class="pie">Ricetta di Fuji X Weekly: <a href="' + esc(v.url) + '" target="_blank" rel="noopener">pagina originale</a>.</p>';
    return { titolo: 'Ricetta', html: h, indietro: '#foto/ricette' };
  }
  const [sez0, argT] = String(arg).split('/');
  const SEZ = prop ? Object.keys(FOTO) : ['adesso', 'situazioni', 'trucchi'];
  const sez = SEZ.indexOf(sez0) >= 0 ? sez0 : (SEZ.indexOf(LS.get('rj.foto', '')) >= 0 ? LS.get('rj.foto') : 'adesso');
  LS.set('rj.foto', sez);
  let h = '<div class="sotto">' + SEZ.map((k) => '<a href="#foto/' + k + '"' + (k === sez ? ' class="qui" aria-current="true"' : '') + '>' + esc(FOTO[k]) + '</a>').join('') + '</div>';
  if (sez === 'adesso') h += vistaAdesso(argT);
  else if (sez === 'situazioni') {
    if (!prop) h += '<p class="tenue" style="margin-bottom:12px">Consigli per le situazioni di luce del viaggio, validi con qualunque fotocamera o telefono.</p>';
    h += '<div class="pannello"><ul class="schede-foto">' + fotoDi('situazione').map((v) => { const r = v.ricetta && ricettaPerChiave(v.ricetta); return '<li><a href="#foto/s/' + esc(v.id) + '"><h3>' + esc(v.titolo) + '</h3><p>' + esc(v.sotto || '') + (r ? '<br><span class="slot" style="margin-top:6px">' + esc(r.slot) + '</span>' + esc(r.titolo) : '') + '</p>' + ICO.freccia + '</a></li>'; }).join('') + '</ul></div>';
  } else if (sez === 'ricette') {
    h += '<p class="tenue" style="margin-bottom:12px">Le sette ricette salvate in fotocamera, con l\'uso consigliato per questo viaggio.</p><div class="pannello"><ul class="schede-foto">' + fotoDi('ricetta').map((v) => '<li><a href="#foto/r/' + esc(v.id) + '"><h3><span class="slot">' + esc(v.slot) + '</span>' + esc(v.titolo) + '</h3><p>' + esc(v.quando || '') + '</p>' + ICO.freccia + '</a></li>').join('') + '</ul></div>';
  } else if (sez === 'fotocamera') {
    const base = fotoDi('base'), f = base.filter((v) => v.fatto).length, gruppi = [];
    base.forEach((v) => { let g = gruppi.find((x) => x.n === v.gruppo); if (!g) gruppi.push(g = { n: v.gruppo, v: [] }); g.v.push(v); });
    h += '<p class="progresso"><span style="--p:' + (base.length ? Math.round(100 * f / base.length) : 0) + '%"></span>' + f + ' di ' + base.length + ' controllate</p>';
    gruppi.forEach((g) => {
      h += '<section class="pannello"><h2>' + esc(g.n) + '</h2><ul class="imp base">' + g.v.map((v) => '<li class="' + (v.fatto ? 'fatto' : '') + '"><button class="spunta' + (v.fatto ? ' on' : '') + '" data-az="fatto" data-sez="foto" data-id="' + esc(v.id) + '" aria-pressed="' + !!v.fatto + '" aria-label="Controllata: ' + esc(v.titolo) + '"></button><span class="k">' + esc(v.titolo) + '</span><span class="v">' + esc(v.valore || '') + '</span><span class="w">' + esc(v.perche || '') + '</span>' + (v.percorso ? '<span class="percorso">' + esc(v.percorso) + '</span>' : '') + '</li>').join('') + '</ul></section>';
    });
  } else {
    [['trucco', 'Trucchi'], ['regola', 'Regole nei luoghi']].forEach((x) => {
      const l = fotoDi(x[0]); if (!l.length) return;
      h += '<h2 class="sez">' + x[1] + '</h2><div class="pannello"><ul class="voci-testo">' + l.map((v) => '<li><h3>' + esc(v.titolo) + '</h3><p>' + esc(v.testo_fisso || v.testo || '') + '</p></li>').join('') + '</ul></div>';
    });
  }
  return { titolo: 'Fotografia', html: h };
}


let installa = null;
function vistaImpostazioni() {
  const modo = modoSync(), prop = proprietario();
  let h = '';
  if (prop) {
  h += '<h2 class="sez">Dove stanno i tuoi dati</h2><section class="pannello pieno"><div id="statoDett">' + htmlStatoSync() + '</div>';
  if (modo === 'github') h += '<p class="tenue">Repository: ' + esc(repo()) + '</p><div class="azioni larghe"><button class="btn" data-az="sync">Sincronizza ora</button><button class="btn chiaro" data-az="togliToken">Scollega GitHub</button></div>';
  else h += '<p class="tenue">Liste e spunte si salvano da sole qui. Per ritrovarle sugli altri dispositivi collega GitHub qui sotto.</p>';
  h += '</section>';


  if (!modo) {
    h += '<h2 class="sez">GitHub</h2><section class="pannello pieno"><p>Sincronizzazione automatica con un tuo repository privato. L\'accesso dura finché il token è valido.</p>' +
      '<details class="guida"><summary>Come si fa, passo per passo</summary><ol>' +
      '<li>Crea un account gratuito su <a href="https://github.com/signup" target="_blank" rel="noopener">github.com</a>, se non lo hai.</li>' +
      '<li>Crea un repository nuovo: dagli un nome (per esempio <b>rajasthan-dati</b>), scegli <b>Private</b> e spunta <b>Add a README file</b>.</li>' +
      '<li>Nelle impostazioni del tuo account apri <b>Developer settings</b>, poi <b>Personal access tokens</b>, <b>Fine-grained tokens</b>, e scegli <b>Generate new token</b>.</li>' +
      '<li>In <b>Repository access</b> scegli <b>Only select repositories</b> e seleziona il repository appena creato.</li>' +
      '<li>In <b>Permissions</b>, sotto <b>Repository permissions</b>, imposta <b>Contents</b> su <b>Read and write</b>. Non serve altro.</li>' +
      '<li>Scegli una scadenza successiva al rientro, genera il token e copialo subito: GitHub lo mostra una volta sola.</li>' +
      '<li>Qui sotto scrivi il repository nella forma <b>utente/nome</b>, incolla il token e salva. Ripeti l\'ultimo passo su ogni dispositivo.</li>' +
      '</ol><p class="tenue">I nomi dei menu sono quelli del sito di GitHub, che è in inglese e può cambiarli leggermente.</p></details>' +
      '<label>Repository dei dati<input id="fRepo" value="' + esc(repo()) + '" placeholder="utente/nome" autocapitalize="off" autocomplete="off" spellcheck="false"></label>' +
      '<label>Token<input id="fToken" type="password" autocomplete="off" placeholder="github_pat_…"></label>' +
      '<p class="err" id="errToken" hidden></p><div class="azioni larghe"><button class="btn chiaro" data-az="salvaToken">Salva e sincronizza</button></div></section>';
  }
  }

  h += htmlImpostazioniGruppo();
  h += '<h2 class="sez">App</h2><section class="pannello pieno">';
  h += '<p>' + (versionePronta ? '<b>È pronta una versione nuova: tocca Aggiorna.</b>' : '<span class="versione-tap" data-az="tapVersione">Versione ' + esc(VERSIONE) + '.</span>') + '</p><div class="azioni" style="margin:10px 0 14px"><button class="btn' + (versioneNuova ? '' : ' chiaro') + '" data-az="aggiornaApp">Aggiorna l\'app</button>' + (installa ? '<button class="btn chiaro" data-az="installa">Installa sul dispositivo</button>' : '') + '<a class="btn chiaro" href="#installa">Come si installa</a></div><p class="tenue" id="msgApp"></p>' +
    '<p class="tenue" style="margin-top:8px">In uso: ' + esc(VERSIONE) + (versioneSito ? '. Sul sito: ' + esc(versioneSito) : '') + '.</p>' +
    '<details class="piega"><summary>L\'app non si aggiorna?</summary><p class="tenue">Riscarica da capo l\'app sul telefono, saltando ogni copia vecchia. Liste, spunte, accesso e foto restano.</p><div class="azioni"><button class="btn chiaro piccolo" data-az="riparaApp">Ripara l\'app</button></div></details>';
  h += '<p class="tenue" id="infoMemoria"></p><p class="tenue" style="margin-top:8px">Contenuti aggiornati al ' + esc(fmtBreve.format(dataDa(CONT.aggiornato))) + ' ' + dataDa(CONT.aggiornato).getFullYear() + '. Il pulsante scarica subito l\'ultima versione; i tuoi dati non vengono toccati.</p>';
  h += '<p class="tenue" style="margin-top:8px">Meteo e qualità dell\'aria: <a href="https://open-meteo.com/" target="_blank" rel="noopener" style="text-decoration:underline">Open-Meteo</a>' + (METEO ? ', aggiornati il ' + esc(fmtOra.format(new Date(METEO.t))) : ', non ancora scaricati') + '.</p><div class="azioni"><button class="btn chiaro" data-az="meteo">Aggiorna il meteo</button></div>' +
    '<p class="tenue" style="margin-top:14px">Le foto di luoghi e piatti (circa 3 MB) si scaricano da sole a ogni avvio, se manca qualcosa, e poi si vedono anche offline. Se il telefono è in risparmio dati le scarichi da qui.</p><div class="azioni"><button class="btn chiaro" data-az="fotoVoci">Controlla e scarica le foto</button></div><p class="tenue" id="msgFoto"></p></section>';
  if (!ACC && codiceGruppo() && vediAdmin()) h += '<details class="piega accesso-admin" open style="margin:18px 2px 0"><summary>Entra come admin</summary>' + htmlAccesso('Accedi col tuo numero di cellulare per gestire il gruppo.') + '</details>';
  return {
    titolo: 'Impostazioni', html: h, indietro: '#viaggio', dopo() {
      // Lo script di Google va caricato prima del tocco: una finestra di accesso aperta in ritardo verrebbe bloccata.
      const el = $('#infoMemoria');
      if (!memoriaOk) { el.textContent = 'La memoria del dispositivo non è disponibile.'; return; }
      if (navigator.storage && navigator.storage.persisted) navigator.storage.persisted().then((p) => { el.textContent = p ? 'Memoria protetta: il sistema non cancellerà i dati per fare spazio.' : 'Memoria non protetta: installa l\'app sulla schermata Home per proteggerla.'; });
    }
  };
}

/* ---------- Finestra di modifica ---------- */
function apriModifica(sez, id) {
  const cfg = LISTE[sez]; const v = id ? voce(sez, id) : null;
  const gruppiNoti = Array.from(new Set(voci(sez).map((x) => x.gruppo).filter(Boolean)));
  let h = '<h2>' + (v ? 'Modifica la voce' : 'Nuova voce') + '</h2>' +
    '<label>Titolo<input name="titolo" required value="' + esc(v ? v.titolo : '') + '"></label>' +
    '<label>Note<textarea name="testo" rows="4">' + esc(v ? v.testo || '' : '') + '</textarea></label>' +
    '<label>Gruppo<input name="gruppo" list="gruppi" value="' + esc(v ? v.gruppo || '' : gruppiNoti[0] || '') + '"><datalist id="gruppi">' + gruppiNoti.map((g) => '<option value="' + esc(g) + '">').join('') + '</datalist></label>';
  if (cfg.conData) h += '<label>Data<input type="date" name="data" value="' + esc(v ? v.data || '' : '') + '"></label>';
  if (cfg.stati) h += '<label>Stato<select name="stato">' + cfg.stati.map((s) => '<option' + ((v ? v.stato : cfg.stati[2]) === s ? ' selected' : '') + '>' + esc(s) + '</option>').join('') + '</select></label>';
  h += '<div class="azioni larghe"><button class="btn" value="salva">Salva</button><button class="btn chiaro" value="annulla" formnovalidate>Annulla</button>' + (v ? '<button class="btn pericolo" type="button" id="btnElimina">Elimina</button>' : '') + '</div>';
  const f = $('#dlgForm'); f.innerHTML = h; f.dataset.sez = sez; f.dataset.id = id || ''; f.dataset.sim = '';
  const be = $('#btnElimina');
  if (be) be.addEventListener('click', () => {
    if (be.dataset.conferma) { elimina(sez, id); $('#dlg').close('eliminata'); }
    else { be.dataset.conferma = '1'; be.textContent = 'Conferma: elimina'; }
  });
  $('#dlg').returnValue = '';
  $('#dlg').showModal();
}
$('#dlg').addEventListener('close', () => {
  const d = $('#dlg'), f = $('#dlgForm');
  if (d.returnValue === 'salva' && f.dataset.sim) salvaSim(f);
  else if (d.returnValue === 'salva') {
    const fd = new FormData(f), sez = f.dataset.sez, id = f.dataset.id || nuovoId();
    const campi = { titolo: String(fd.get('titolo') || '').trim(), testo: String(fd.get('testo') || '').trim(), gruppo: String(fd.get('gruppo') || '').trim() };
    if (fd.has('data')) campi.data = fd.get('data') || '';
    if (fd.has('stato')) campi.stato = fd.get('stato');
    if (!f.dataset.id) campi.ord = 5000;
    if (campi.titolo) scrivi(sez, id, campi);
  }
  disegna();
});

/* ---------- Eventi ---------- */
const timerCampo = {};
function campoDi(el) { const k = el.dataset && el.dataset.campo; if (!k) return null; const i = k.indexOf('|'); return { k, sez: k.slice(0, i), id: k.slice(i + 1) }; }
$('#vista').addEventListener('input', (e) => {
  if (e.target.id === 'fCerca') { clearTimeout(timerCerca); const v = e.target.value.trim(); timerCerca = setTimeout(() => cercaPosti(v), 350); return; }
  bozzaDaCampo(e.target); aggDaCampo(e.target);
  const c = campoDi(e.target); if (!c) return;
  const ta = e.target;
  clearTimeout(timerCampo[c.k]);
  timerCampo[c.k] = setTimeout(() => { timerCampo[c.k] = null; scrivi(c.sez, c.id, { testo: ta.value }); }, 600);
  ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 2 + 'px';
});
$('#vista').addEventListener('focusout', (e) => {
  const c = campoDi(e.target);
  if (c && timerCampo[c.k]) { clearTimeout(timerCampo[c.k]); timerCampo[c.k] = null; const v = voce(c.sez, c.id); if (!v || v.testo !== e.target.value) scrivi(c.sez, c.id, { testo: e.target.value }); }
  if (disegnoRimandato) setTimeout(() => { if (!staScrivendo()) disegna(); }, 250);
});
$('#vista').addEventListener('change', (e) => {
  if (bozzaDaCampo(e.target)) { disegna(); return; }
  if (e.target.dataset && e.target.dataset.a) { aggDaCampo(e.target); return; }
  const sp = e.target.dataset && (e.target.dataset.simpos || e.target.dataset.simruolo);
  if (sp) {
    const i = sp.indexOf('|'), s = voce('simulatore', sp.slice(0, i)), x = sp.slice(i + 1), val = e.target.value;
    if (!s) return;
    if (e.target.dataset.simpos) { const pos = Object.assign({}, s.pos); if (val === 'casa') delete pos[x]; else pos[x] = val; scrivi('simulatore', s.id, { pos }); }
    else {
      const cont = Object.assign({}, s.cont);
      if (val === 'fuori') {
        delete cont[x];
        // Chi stava dentro il contenitore tolto torna fuori: gli oggetti a casa, i contenitori fuori dallo scenario.
        const pos = Object.assign({}, s.pos); Object.keys(pos).forEach((k) => { if (pos[k] === x) delete pos[k]; });
        Object.keys(cont).forEach((k) => { if (cont[k] === 'dentro:' + x) delete cont[k]; });
        scrivi('simulatore', s.id, { cont, pos });
      } else { cont[x] = val; scrivi('simulatore', s.id, { cont }); }
    }
    disegna();
    return;
  }
});
// Il foglio dei comandi dell'agenda sta fuori da #vista.
document.addEventListener('click', async (e) => { const el = e.target.closest && e.target.closest('#agFoglio [data-az], #agVelo'); if (!el) return; if (azioneAgenda(el.dataset.az, el)) return; if (await azioneGruppo(el.dataset.az, el)) return; await azioneInstalla(el.dataset.az, el); });
$('#vista').addEventListener('click', async (e) => {
  const el = e.target.closest('[data-az]'); if (!el) return;
  const az = el.dataset.az, sez = el.dataset.sez, id = el.dataset.id;
  if (await azioneAccount(az, el)) return;
  if (azioneAgenda(az, el)) return;
  if (await azioneGruppo(az, el)) return;
  if (await azioneAdmin(az, el)) return;
  if (await azioneDaFare(az, el)) return;
  if (await azioneMomento(az, el)) return;
  if (await azioneInstalla(az, el)) return;
  if (az === 'condScelta') { const x = scelte().find((q) => q.id === id); if (x) condividiScelta(x); return; }
  if (az === 'vistaLuoghi') {
    VISTA_LUOGHI = el.dataset.v; const m = VISTA_LUOGHI === 'mappa';
    document.querySelectorAll('[data-az=vistaLuoghi]').forEach((b) => { const on = b.dataset.v === VISTA_LUOGHI; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    document.querySelectorAll('.mappa-luoghi-box').forEach((x) => { x.hidden = !m; }); document.querySelectorAll('.lista-luoghi').forEach((x) => { x.hidden = m; });
    if (m) montaMappaLuoghi(); return;
  }
  if (az === 'schedaT') { attivaSchedaTappa(el.dataset.v); const f = $('.fascia'); if (f) { const y = f.offsetTop + f.offsetHeight - 60; if (window.scrollY > y) window.scrollTo(0, y); } return; }
  if (az === 'ordMangia') { LS.set('rj.ordMangia', el.dataset.v); disegna(); return; }
  if (az === 'volo') { LS.set('rj.volo', el.dataset.v); disegna(); return; }
  if (az === 'segno') { const s = voce('segni', id); scrivi('segni', id, { fatto: !(s && s.fatto) }); el.classList.toggle('on'); el.setAttribute('aria-pressed', el.classList.contains('on')); }
  else if (az === 'fatto') { const v = voce(sez, id); if (v) { scrivi(sez, id, { fatto: !v.fatto }); disegna(); } }
  else if (az === 'stato') { const v = voce(sez, id), st = LISTE[sez].stati; if (v) { scrivi(sez, id, { stato: st[(st.indexOf(v.stato || st[0]) + 1) % st.length] }); disegna(); } }
  else if (az === 'modifica') apriModifica(sez, id);
  else if (az === 'nuova') apriModifica(sez, null);
  else if (az === 'simNuovo') apriSim(el.dataset.tipo, null);
  else if (az === 'simMod') apriSim(el.dataset.tipo, id);
  else if (az === 'simDuplica') {
    const s = voce('simulatore', id); if (!s) return;
    const nid = nuovoId();
    scrivi('simulatore', nid, { tipo: 'scenario', titolo: s.titolo + ' (copia)', testo: s.testo || '', limCabina: s.limCabina || 0, limPersonale: s.limPersonale || 0, limStiva: s.limStiva || 0, cont: Object.assign({}, s.cont), pos: Object.assign({}, s.pos), ord: (s.ord || 0) + 1 });
    location.hash = '#sim/' + nid;
  }
  else if (az === 'sync') sincronizza(true);
  else if (az === 'fotoVoci') { el.disabled = true; await scaricaFotoVoci($('#msgFoto')); el.disabled = false; }
  else if (az === 'aggiornaApp') { el.disabled = true; await aggiornaApp($('#msgApp')); el.disabled = false; }
  else if (az === 'riparaApp') { el.disabled = true; await aggiornaApp($('#msgApp'), true); el.disabled = false; }
  else if (az === 'tema') { LS.set('rj.tema', el.dataset.v); applicaTema(); disegna(); }
  else if (az === 'meteo') { el.disabled = true; await aggiornaMeteo(true); disegna(); }
  else if (az === 'togliToken') { LS.del('rj.token'); statoSync.fase = 'fermo'; disegna(); }
  else if (az === 'salvaToken') {
    const t = $('#fToken').value.trim(), r = $('#fRepo').value.trim().replace(/^https:\/\/github\.com\//, '').replace(/\/$/, ''), err = $('#errToken');
    const mostra = (m) => { err.textContent = m; err.hidden = false; };
    if (!t || !/^[\w.-]+\/[\w.-]+$/.test(r)) { mostra('Inserisci il token e il repository nella forma utente/nome.'); return; }
    if (!navigator.onLine) { mostra('Serve la rete per verificare il token.'); return; }
    el.disabled = true; LS.set('rj.token', t); LS.set('rj.repo', r);
    try {
      const p = await gh('');
      if (p.status === 200) { const j = await p.json(); if (j.permissions && j.permissions.push === false) throw new Error('Il token può leggere il repository ma non scriverci.'); }
      else if (p.status === 401) throw new Error('Token non valido o scaduto.');
      else throw new Error('Repository non trovato, o il token non vi ha accesso.');
      disegna(); sincronizza(true);
    } catch (x) { LS.del('rj.token'); el.disabled = false; mostra(/fetch|Network|Load failed/i.test(x.message) ? 'Rete non raggiungibile.' : x.message); aggiornaStato(); }
  }

  else if (az === 'installa' && installa) { installa.prompt(); installa = null; }
});
$('#back').addEventListener('click', () => { if (PILA.length) history.back(); else location.hash = $('#back').dataset.dove || '#viaggio'; });
document.querySelector('.tab').addEventListener('click', (e) => { const a = e.target.closest('a'); if (a && a.getAttribute('href') !== location.hash) DA_TAB = true; });
$('#stato').addEventListener('click', () => { location.hash = '#impostazioni'; });
// L'avviso viene creato qui se la pagina sul dispositivo è ancora quella vecchia:
// pagina e script possono essere di versioni diverse per una apertura.
(function preparaAvvisoVersione() {
  let b = $('#bannerVersione');
  if (!b) {
    b = document.createElement('div'); b.className = 'nuova'; b.id = 'bannerVersione'; b.hidden = true;
    b.innerHTML = '<p><b>È pronta una versione nuova dell\'app.</b> <span id="msgVersione"></span></p><button id="btnVersione">Aggiorna</button>';
    const v = $('#vista'); v.parentNode.insertBefore(b, v);
  }
  $('#btnVersione').addEventListener('click', (e) => { e.target.disabled = true; aggiornaApp($('#msgVersione')).then(() => { e.target.disabled = false; }); });
})();
window.addEventListener('hashchange', () => { cambioRotta(); const F = $('#agFoglio'); if (F && F.classList.contains('su')) agChiudi(true); leggiRotta(); window.scrollTo(0, 0); disegna(); ripristina(); }); // prima in cima, poi dopo() può scorrere a una sezione
window.addEventListener('online', () => { sincronizza(false); aggiornaMeteo(false); grSincronizza(); mieSincronizza(); });
window.addEventListener('offline', aggiornaStato);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { sincronizza(true); aggiornaMeteo(false); controllaVersione(); grSincronizza(); mieSincronizza(); } });
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installa = e; if (['impostazioni', 'installa', 'invito'].indexOf(rotta.nome) >= 0) disegna(); });
setTimeout(azzeramentoUnaTantum, 1500);
setInterval(() => sincronizza(false), 5 * 60 * 1000);
setInterval(() => { if (document.visibilityState === 'visible') grSincronizza(); }, 2 * 60 * 1000);

/* ---------- Avvio ---------- */
(async function avvio() {
  if (!memoriaOk) mostraAvvisoMemoria();
  leggiRotta();
  aggiungiIconeTesta();
  aggiungiSchedaItinerari();
  aggiungiSchedaDaFare();
  await caricaContenuti();
  disegna();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => { /* senza service worker l'app funziona solo online */ });
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  sincronizza(true);
  aggiornaMeteo(false);
  controllaVersione();
  // All'avvio si scaricano le foto mancanti (testate, luoghi e piatti), una alla volta, senza bloccare l'app.
  scaricaFoto().then(() => { const c = navigator.connection; if (!(c && c.saveData)) setTimeout(() => scaricaFotoVoci(), 4000); });
  grSincronizza(); codiceAdmin(); mieSincronizza();
})();

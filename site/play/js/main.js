// NULL//VOID in the browser (Phase 9, docs/WEB.md): starts .NET, then shows what it answers. Every rule lives in the
// .NET side (the same libraries as the Windows build); this page samples the keyboard, forwards UI events, keeps the
// user's files in localStorage, and draws.

import { dotnet } from '../_framework/dotnet.js';
import { World, loadArt } from './world.js';
import { RoomMap } from './map.js';
import { Sounds } from './sound.js';

const $ = (id) => document.getElementById(id);
const STORE = { config: 'nullvoid.config.json', progress: 'nullvoid.progress.json' };
const KEYS = { KeyA: 1, KeyD: 2, KeyW: 4, KeyS: 8, Space: 16, ShiftLeft: 32, ShiftRight: 32 };
const BASE = { w: 1280, h: 720 };

let game;
let world;
let roomMap;
let sounds;
let screen = null;
let context = null;
let pause = null;
let held = 0;
let pressed = 0;
let starting = false;
let last = performance.now();
let timers = {};
// Moving averages of the time spent per frame in .NET and in drawing (milliseconds), for diagnostics.
const stats = { frame: 0, draw: 0 };
window.nullVoidStats = stats;

// ---- start ----

async function boot() {
  const status = $('boot-status');
  try {
    const runtime = await dotnet.withDiagnosticTracing(false).create();
    const config = runtime.getConfig();
    const exports = await runtime.getAssemblyExports(config.mainAssemblyName);
    await runtime.runMain();
    game = exports.NullVoid.Web.WebExports;
    status.textContent = 'LOADING ART…';
    const art = await loadArt('art/');
    world = new World($('world'), art);
    roomMap = new RoomMap($('map'));
    sounds = new Sounds(JSON.parse(game.Sounds()));
    bindInput();
    bindButtons();
    resize();
    window.addEventListener('resize', resize);
    const language = (navigator.languages?.[0] ?? navigator.language ?? 'en').slice(0, 2);
    apply(game.Boot(read(STORE.config), read(STORE.progress), language));
    $('boot').hidden = true;
    requestAnimationFrame(tick);
  } catch (error) {
    console.error(error);
    status.textContent = `STARTUP FAILED: ${error.message ?? error}`;
  }
}

function read(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

function write(key, value) {
  try {
    if (value === null || value === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch { /* private mode: the files live for this visit only */ }
}

// The Godot window is 1280×720 with "canvas_items" / "expand": the interface scales with the smaller ratio and a wider
// window shows more; the world is drawn at a third of the interface's pixels (the SubViewport's stretch_shrink 3).
function resize() {
  const scale = Math.min(window.innerWidth / BASE.w, window.innerHeight / BASE.h);
  const app = $('app');
  app.style.width = `${window.innerWidth / scale}px`;
  app.style.height = `${window.innerHeight / scale}px`;
  app.style.transform = `scale(${scale})`;
  const pixel = 3 * scale;
  world.resize(Math.ceil(window.innerWidth / pixel), Math.ceil(window.innerHeight / pixel));
}

// ---- the frame loop ----

function tick(now) {
  const dt = Math.min(0.25, (now - last) / 1000);
  last = now;
  if (screen === 'run' && !starting) {
    // A key pressed and released between two frames still counts as held for one frame.
    const t0 = performance.now();
    apply(game.Frame(dt, held | pressed, pressed));
    pressed = 0;
    const t1 = performance.now();
    world.draw(dt);
    const t2 = performance.now();
    stats.frame = stats.frame * 0.95 + (t1 - t0) * 0.05;
    stats.draw = stats.draw * 0.95 + (t2 - t1) * 0.05;
  }
  requestAnimationFrame(tick);
}

// ---- what .NET answers ----

function apply(json) {
  const state = JSON.parse(json);
  if (state.lang) document.documentElement.lang = state.lang;
  if (state.storage) {
    write(STORE.config, state.storage.config);
    write(STORE.progress, state.storage.progress);
  }
  if (state.screen) showScreen(state.screen);
  if (state.menu) showMenu(state.menu);
  if (state.scene) world.load(state.scene);
  if (state.deck) showDeck(state.deck);
  if (state.overview) showOverview(state.overview);
  if (state.hud) showHud(state.hud);
  if (state.frame) {
    world.frame(state.frame);
    $('hud-step').textContent = state.frame.step;
  }
  if (state.status) showStatus(state.status);
  if (state.result) showResult(state.result);
  if (state.context) showContext(state.context);
  if (state.pause) showPause(state.pause);
  if (state.training) showTraining(state.training);
  if (state.sounds) for (const cue of state.sounds) sounds.play(cue);
  if (state.notice) flash('notice', state.notice, 2.5);
  if (state.banner) flash('cheat', state.banner, 2.5);
  if (state.error) { $('error').textContent = state.error; $('error').hidden = false; }
  if (state.loading) showLoading(state.loading, state.start);
}

function flash(id, text, seconds) {
  const element = $(id);
  element.textContent = text;
  element.hidden = false;
  clearTimeout(timers[id]);
  timers[id] = setTimeout(() => { element.hidden = true; }, seconds * 1000);
}

function showScreen(name) {
  screen = name;
  $('menu').hidden = name !== 'menu';
  $('run').hidden = name !== 'run';
  $('world').hidden = name !== 'run';
  $('vignette').hidden = name !== 'run';
  if (name === 'menu') {
    context = null;
    pause = null;
    $('map-panel').hidden = true;
    $('editor').value = '';
    clearResult();
    $('error').hidden = true;
  }
}

function showMenu(menu) {
  $('menu-title').textContent = menu.title;
  $('menu-version').textContent = menu.version;
  $('menu-new').textContent = menu.newGame;
  $('menu-training').textContent = menu.training;
  $('menu-quit').textContent = menu.quit;
  $('menu-status').textContent = menu.status;
  $('offer-title').textContent = menu.offerTitle;
  $('offer-text').textContent = menu.offerText;
  $('offer-begin').textContent = menu.beginTraining;
  $('offer-skip').textContent = menu.skipOffer;
  if (starting) return;
  $('menu-loading').hidden = true;
  $('menu-main').hidden = menu.offer;
  $('menu-offer').hidden = !menu.offer;
  for (const b of document.querySelectorAll('#menu button')) b.disabled = false;
  if (!document.activeElement || document.activeElement === document.body || document.activeElement.closest('#menu')?.hidden !== false) {
    (menu.offer ? $('offer-begin') : $('menu-new')).focus();
  } else {
    (menu.offer ? $('offer-begin') : $('menu-new')).focus();
  }
}

// The screen that asked says at once that a run is being prepared; the run is built once the line has been drawn.
function showLoading(text, start) {
  starting = true;
  if (screen === 'menu') {
    for (const b of document.querySelectorAll('#menu button')) b.disabled = true;
    $('menu-main').hidden = true;
    $('menu-offer').hidden = true;
    $('menu-loading').textContent = text;
    $('menu-loading').hidden = false;
  } else {
    $('pause').hidden = false;
    $('pause-title').textContent = text;
    $('pause-detail').hidden = true;
    for (const b of document.querySelectorAll('.pause-button')) b.disabled = true;
  }
  requestAnimationFrame(() => requestAnimationFrame(() => {
    try {
      apply(game.StartRun(start === 'training'));
    } finally {
      starting = false;
      for (const b of document.querySelectorAll('.pause-button')) b.disabled = false;
      if (screen === 'menu') {
        $('menu-loading').hidden = true;
        $('menu-main').hidden = false;
        for (const b of document.querySelectorAll('#menu button')) b.disabled = false;
      }
      last = performance.now();
    }
  }));
}

function showHud(hud) {
  $('hud-room').textContent = hud.room;
  $('hud-terminal').textContent = hud.terminalName;
  $('hud-id').textContent = hud.terminalId;
  $('hud-access').textContent = hud.access;
  const safety = $('hud-safety');
  safety.textContent = hud.safety;
  safety.title = hud.safetyTip;
  safety.className = hud.safe ? 'safe' : 'exposed';
  $('hud-step').textContent = hud.step;
  $('hud-map').textContent = hud.mapButton;
  $('hud-exit').textContent = hud.exitButton;
}

function showDeck(deck) {
  $('schema-title').textContent = deck.schemaTitle;
  $('execute').textContent = deck.execute;
  $('editor-hint').textContent = deck.editorHint;
  $('map-title').textContent = deck.mapTitle;
  $('map').title = deck.mapTooltip;
  $('systems-title').textContent = deck.systemsTitle;
  const words = deck.legend;
  const legend = $('map-legend');
  legend.innerHTML = '';
  for (const [mark, word, colour] of [['■', words[0], 'rgb(247,204,115)'], ['■', words[1], 'rgb(115,191,217)'], ['—', words[2], 'rgb(115,199,140)'],
    ['—', words[3], 'rgb(230,168,77)'], ['—', words[4], 'rgb(224,97,84)'], ['┄', words[5], 'rgb(140,148,145)']]) {
    const span = document.createElement('span');
    span.style.color = colour;
    span.textContent = `${mark} ${word}  `;
    legend.append(span);
  }
  const schema = $('schema');
  schema.innerHTML = '';
  if (deck.unavailable) {
    const item = document.createElement('div');
    item.className = 'column';
    item.textContent = 'unavailable';
    item.title = deck.unavailable;
    schema.append(item);
    return;
  }
  for (const table of deck.schema) {
    const head = document.createElement('div');
    head.className = 'table';
    head.textContent = table.name;
    head.title = table.tip;
    head.dataset.name = table.name;
    const columns = [];
    head.addEventListener('click', (e) => {
      if (e.offsetX < 20) {
        head.classList.toggle('collapsed');
        for (const c of columns) c.hidden = head.classList.contains('collapsed');
      }
      select(head);
    });
    schema.append(head);
    for (const column of table.columns) {
      const row = document.createElement('div');
      row.className = 'column';
      row.title = column.tip;
      row.dataset.name = column.name;
      row.innerHTML = '<span class="name"></span><span class="type"></span>';
      row.firstChild.textContent = column.name;
      row.lastChild.textContent = column.type;
      row.addEventListener('click', () => select(row));
      columns.push(row);
      schema.append(row);
    }
  }
  schema.querySelectorAll('[data-name]').forEach((item) => item.addEventListener('dblclick', () => insert(item.dataset.name)));
}

function select(item) {
  for (const s of document.querySelectorAll('#schema .selected')) s.classList.remove('selected');
  item.classList.add('selected');
}

// Double-clicking a table or column inserts its name at the caret (GameplayScreen.InsertSchemaName).
function insert(name) {
  const editor = $('editor');
  const start = editor.selectionStart ?? editor.value.length;
  const end = editor.selectionEnd ?? start;
  editor.value = editor.value.slice(0, start) + name + editor.value.slice(end);
  editor.selectionStart = editor.selectionEnd = start + name.length;
  editor.focus();
  updateExecute();
}

function showOverview(overview) {
  world.overview(overview);
  roomMap.show(overview.map);
  $('hud-room').textContent = overview.room;
  const systems = $('systems');
  systems.innerHTML = '';
  for (const line of overview.systems) {
    const div = document.createElement('div');
    div.className = `line ${line.colour}`;
    div.textContent = line.text;
    systems.append(div);
  }
}

function showStatus(status) {
  const element = $('status');
  element.textContent = status.text;
  element.title = status.text;
  element.className = `status ${status.colour}`;
}

function clearResult() {
  $('results').innerHTML = '';
  $('messages').innerHTML = '';
}

function showResult(result) {
  showStatus(result.status);
  clearResult();
  if (result.columns) {
    const table = document.createElement('table');
    const head = table.createTHead().insertRow();
    for (const column of result.columns) {
      const th = document.createElement('th');
      th.textContent = column.name;
      th.title = column.tip;
      th.style.minWidth = `${column.chars * 9 + 16}px`;
      head.append(th);
    }
    const body = table.createTBody();
    for (const row of result.rows) {
      const tr = body.insertRow();
      for (const cell of row) {
        const td = tr.insertCell();
        td.textContent = cell.t;
        if (cell.n) td.className = 'null';
        if (cell.tip) td.title = cell.tip;
      }
    }
    $('results').append(table);
  }
  for (const line of result.messages) {
    const div = document.createElement('div');
    div.className = `line ${line.colour}`;
    div.textContent = line.text;
    $('messages').append(div);
  }
  world.mark(result.marks);
}

function showContext(next) {
  context = next;
  world.setDeckOpen(next.deckOpen);
  const deck = $('deck');
  deck.hidden = !next.deckOpen;
  deck.classList.toggle('combat', !next.sqlFocus);
  $('deck-title').textContent = next.deckTitle;
  $('hud-deck').textContent = next.deckButton;
  $('hints').textContent = next.hints;
  if (next.keyboard === 'sql') {
    if (document.activeElement !== $('editor')) $('editor').focus();
  } else if (next.keyboard === 'gameplay') {
    if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
  }
}

function showPause(next) {
  pause = next;
  if (starting) return;
  $('pause').hidden = !next.visible;
  $('pause-title').textContent = next.title;
  $('pause-detail').hidden = !next.detail;
  $('pause-detail').textContent = next.detail ?? '';
  for (const button of next.buttons) {
    const element = $(`pause-${button.id}`);
    element.textContent = button.text;
    element.hidden = !button.visible;
    element.disabled = false;
  }
  if (next.focus) $(`pause-${next.focus}`).focus();
}

function showTraining(training) {
  $('training').hidden = false;
  $('training-header').textContent = training.header;
  $('training-title').textContent = training.title;
  $('training-text').textContent = training.text;
  $('training-keys').textContent = training.keys;
  const feedback = $('training-feedback');
  feedback.hidden = !training.feedback;
  feedback.textContent = training.feedback ?? '';
  feedback.className = `t-feedback ${training.feedbackKind ?? ''}`;
  $('training-footer').textContent = training.footer;
}

// ---- input ----

function command(name) {
  if (screen === 'run' && !starting) apply(game.Command(name));
}

function typing(target) {
  return target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement;
}

function bindInput() {
  window.addEventListener('keydown', (e) => {
    sounds.unlock();
    if (e.code in KEYS) {
      if (!e.repeat) pressed |= KEYS[e.code];
      held |= KEYS[e.code];
    }

    if (screen === 'run') {
      // F2, F1 and ESCAPE are handled before any control sees them (GameplayScreen._Input).
      if (e.code === 'F2' || e.code === 'F1' || e.code === 'Escape') {
        e.preventDefault();
        if (!e.repeat) command(e.code === 'F2' ? 'ToggleDeck' : e.code === 'F1' ? 'SwitchFocus' : 'Escape');
        return;
      }
      if (typing(e.target)) {
        if (e.target === $('editor') && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          if (!e.repeat) execute();
        }
        return;
      }
      if (e.code === 'KeyM' && !e.ctrlKey && !e.altKey && !e.metaKey && !e.repeat) {
        $('map-panel').hidden = !$('map-panel').hidden;
      }
      // In play, SPACE and SHIFT belong to the operator, not to a focused button or the page's scrolling.
      if (context?.keyboard === 'gameplay' && (e.code === 'Space' || e.code.startsWith('Arrow'))) e.preventDefault();
    } else if (screen === 'menu' && e.code === 'Escape' && !$('menu-offer').hidden) {
      apply(game.CancelOffer());
      return;
    }

    // The secret code: physical letters typed outside a text field, in the menu or while playing.
    if (!e.repeat && /^Key[A-Z]$/.test(e.code) && !typing(e.target) && !e.ctrlKey && !e.altKey && !e.metaKey) {
      apply(game.Key(e.code.slice(3)));
    }
  }, true);
  window.addEventListener('keyup', (e) => {
    if (e.code in KEYS) {
      const other = e.code === 'ShiftLeft' ? 'ShiftRight' : e.code === 'ShiftRight' ? 'ShiftLeft' : null;
      if (!other || !down.has(other)) held &= ~KEYS[e.code];
    }
    down.delete(e.code);
  }, true);
  const down = new Set();
  window.addEventListener('keydown', (e) => down.add(e.code), true);
  window.addEventListener('blur', () => { held = 0; down.clear(); command('WindowFocusLost'); });
  window.addEventListener('focus', () => command('WindowFocusGained'));
  document.addEventListener('visibilitychange', () => command(document.hidden ? 'WindowFocusLost' : 'WindowFocusGained'));

  // A click on the Deck gives it the keyboard; a click anywhere else gives it to the world.
  window.addEventListener('mousedown', (e) => {
    sounds.unlock();
    if (screen === 'run' && context?.deckOpen && !context.paused && !starting) {
      command(e.target.closest('#deck') ? 'PointerOnTerminal' : 'PointerOnWorld');
    }
  }, true);

  $('editor').addEventListener('input', updateExecute);
}

function updateExecute() {
  $('execute').disabled = $('editor').value.trim() === '';
}

function execute() {
  if (screen !== 'run' || starting) return;
  apply(game.Submit($('editor').value));
}

function bindButtons() {
  $('menu-new').addEventListener('click', () => apply(game.NewGame()));
  $('menu-training').addEventListener('click', () => apply(game.Training()));
  $('menu-quit').addEventListener('click', () => { window.location.href = '../'; });
  $('offer-begin').addEventListener('click', () => apply(game.AnswerOffer(true)));
  $('offer-skip').addEventListener('click', () => apply(game.AnswerOffer(false)));
  // HUD buttons never take the keyboard, so SPACE and ENTER reach the operator, not a button.
  for (const id of ['hud-deck', 'hud-map', 'hud-exit']) $(id).addEventListener('mousedown', (e) => e.preventDefault());
  $('hud-deck').addEventListener('click', () => command('ToggleDeck'));
  $('hud-map').addEventListener('click', () => { $('map-panel').hidden = !$('map-panel').hidden; });
  $('hud-exit').addEventListener('click', () => { if (!starting) apply(game.Pause('mainMenu')); });
  $('execute').addEventListener('click', execute);
  for (const button of document.querySelectorAll('.pause-button')) {
    button.addEventListener('click', () => { if (!starting) apply(game.Pause(button.dataset.button)); });
  }
}

boot();

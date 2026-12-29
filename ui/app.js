// SPDX-License-Identifier: MIT
// SOUL CALIBUR VI Conventus UI (the SC6 netplay launcher). Talks to the lobby server over WebSocket and to the local game bridge
// (the UE4SS mod inside SoulcaliburVI.exe) over ws://127.0.0.1:7462 when a match starts.
import { installTournament } from './tournament.js';
import { installFriends } from './friends.js';
import { installProfilePage } from './profile-page.js';
import { installAccountDelete } from './account-delete.js';
import { gridRows, selectSteps, sideArt, tileArt, stageArt, stageShape, moveCursor, panelSlot, stageTurn } from './select-layout.js';
import { looksOf, colorPic, weaponPic } from './looks.js';
import { creationsAllowed, creationTiles, creationLock, creationPanel, creationVs } from './creations-ui.js';
import { prepared, afterChange, lockMessage, announcerLines, stoppedReason } from './ranked-practice.js';
import { modeScreen, modeBackText, leavesForMenu, searchBackAction, searchAgain, searchFromStatus } from './mode-nav.js';
import { createGoodbye, HOLD_MS } from './goodbye.js';
import { createMusic, gameHeard } from './music.js';
import { createSfx } from './sfx.js';
import { createBurn } from './burn.js';
import { createVsClouds } from './vs-clouds.js';
import { centreArt, nameEms } from './vs-art.js';
import { createLook } from './look.js';
import { createHealthBars } from './healthbars.js';
import { createDownloads } from './downloads.js';
import { createGallery } from './gallery.js';
import { createScreenSetup, setupDue } from './screen-setup.js';
import { versionLine, oldServerText } from './version-line.js';
import { installLockdown } from './lockdown.js';
import { nearestInDirection, rowStep, DIRS, backTarget, backStep, firstOption, isTab } from './spatial-nav.js';
import { menuInfoHtml, menuPic } from './menu-info.js';
import { keySteers, launcherKey, pointedControl } from './input-mode.js';
import { createOsk, isTextField } from './osk.js';
import { dpadIcon, padIcon } from './pad-icons.js';
import { STICK_ROWS, ACTIONS, normalizeBinds, defaultBinds } from './binds.js';
import { LEVELS, normalizeSound, withPreset, withLevel } from './sound.js';
import { parseMhr, RATE } from './ears.js';
import { OWN, SUGGESTED, STAGE_CODES, STAGE_NAMES, normalizeStageLight, stageLightOf, withStageLight, picsOf, mixOf, mixLight } from './stage-light.js';
import { createEarTest, renderPath, madeSteps } from './eartest.js';
import { stickHtml, boardView, paintBoard } from './btncheck.js';
import { ASK, CONTROLS, createSetup, gamepads, padBusy, padId, padName, padFamily, FAMILIES, rawGamepads, saveMap, savedMaps, unknownPads } from './pads.js';
import { watchHintHtml, lobbyWatchBar, fightQueue, isResultOf } from './watch-view.js';
import { valueKey, valueKind, stepIndex, holdRepeats, isValueControl, chevronSide } from './value-edit.js';
import { hdrView, screenOptions } from './hdr-ui.js';
import { fitZoom } from './fit.js';
import { netBadge } from './lobby-net.js';
import { chatText, chatFilterOn, setChatFilter } from './chatfilter.js';
import { rankIcon, rankBadge } from './rankicons.js';
import { installRankUp, rankUpOf, previewRankUp } from './rankup.js';
import { motionOk } from './embers.js';
import { pauseSky } from './scene.js';
import { avatarHtml, noteAvatars, setAvatarLobby, syncMyPicture, steamPictureOn, setSteamPicture } from './avatar.js';
const $ = s => document.querySelector(s);
const CREATION_FAILED = 'A created fighter could not be loaded on one PC; the match was cancelled. Nothing was counted. ' +
  'Game files may be missing or damaged: in Steam, verify the integrity of SOULCALIBUR VI\'s files.';
const $$ = s => [...document.querySelectorAll(s)];
// ?bridge=PORT lets a second test window on the same PC use another local agent.
let BRIDGE_URL = `ws://127.0.0.1:${Number(new URLSearchParams(location.search).get('bridge')) || 7462}`;
// Launcher mode: the page is served by the local bridge (GET /config.json answers), which also runs the game.
let CONFIG = null;

// ---------- screen scaling ----------
// The layout is designed for a 1280 x 900 window. Bigger windows (full screen 1080p/1440p/4K, 16:9 or 21:9) zoom the
// whole page so it fills the height; the width that is left over on wide screens goes to the background (content
// widths are capped). Never below 1: small windows keep the normal layout and its breakpoints.
function fitScreen() {
  const z = fitZoom(innerWidth, innerHeight);
  const root = document.documentElement;
  root.style.zoom = z;
  root.style.setProperty('--vh', `${innerHeight / z / 100}px`);
  root.style.setProperty('--vw', `${innerWidth / z / 100}px`);
}
addEventListener('resize', fitScreen);
fitScreen();

let pp = null;                     // the player profile page (profile-page.js), installed at the end
const playerLink = (id, name) => pp?.nameLink(id, name) ?? esc(name);
const S = {
  guard: { server: null, local: null },   // version guard: lobby server / bridge warnings (renderGuard)
  ws: null, me: null, token: null, roster: [], lobby: null, lobbies: [],   // token: the one saved for the server we connect to (connect)
  match: null, start: null, cursor: 0, locked: false, search: null, stats: null, screen: 'title', bridge: null,
  game: null,
};

// ---------- server connection ----------
function serverUrl() {
  let saved = localStorage.getItem('sc6.server');
  // the official lobby's old unencrypted address (0.3.11 and older) becomes its encrypted one (security review 2026-12-21)
  if (saved === 'ws://159.89.53.1:7460/ws') { saved = 'wss://conventus-sc6.duckdns.org/ws'; localStorage.removeItem('sc6.server'); }
  if (saved) return saved;
  if (CONFIG?.lobby) return CONFIG.lobby;
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  return location.host ? `${proto}://${location.host}/ws` : 'wss://conventus-sc6.duckdns.org/ws';
}

// ---------- session tokens: one per lobby server ----------
// A token goes only to the server that issued it: one key for every server used to send it to whichever server the
// player switched to, so another lobby's operator got a 30-day login to this one (security review 2026-12-21).
const OFFICIAL_LOBBIES = ['wss://conventus-sc6.duckdns.org/ws', 'ws://159.89.53.1:7460/ws'];   // one server, two addresses
const tokenKey = url => 'sc6.token@' + (OFFICIAL_LOBBIES.includes(url) ? 'official' : url);
function loadToken(url) {
  const k = tokenKey(url);
  if (!localStorage.getItem(k) && localStorage.getItem('sc6.token') && OFFICIAL_LOBBIES.includes(url)) {
    localStorage.setItem(k, localStorage.getItem('sc6.token'));   // a token saved before 0.3.12 (the official lobby's)
  }
  localStorage.removeItem('sc6.token'); sessionStorage.removeItem('sc6.token');
  return sessionStorage.getItem(k) ?? localStorage.getItem(k);
}
function saveToken(url, token) { sessionStorage.setItem(tokenKey(url), token); localStorage.setItem(tokenKey(url), token); }
function clearToken(url) { sessionStorage.removeItem(tokenKey(url)); localStorage.removeItem(tokenKey(url)); S.token = null; }

// what this launcher understands beyond the basic protocol: tournament updates as deltas (rust-server tn_scale.rs)
const CAPS = ['tn.delta'];
function connect() {
  const url = serverUrl();
  $('#server-url').value = url;
  S.token = loadToken(url);
  let ws;
  try { ws = new WebSocket(url); } catch {
    S.online = false; S.ws = null; renderTitle();
    const msg = `Invalid server address "${url}". It must look like ws://host:7460/ws. Fix it below or in Options.`;
    $('#login-err').textContent = msg; if (S.screen !== 'login') toast(msg);
    return;
  }
  S.ws = ws;
  ws.onopen = () => { S.online = true; renderTitle(); uiLog('lobby connected'); S.token = loadToken(url); };
  ws.onmessage = ev => { const m = JSON.parse(ev.data); (H[m.t] ?? (() => {}))(m); };
  ws.onclose = () => {
    if (S.ws !== ws) return;
    uiLog('lobby connection closed - reconnecting');
    const was = S.online; S.online = false; renderTitle();
    if (S.search) { S.search.lost = true; if (S.offer) H['mm.offer_end']({ offerId: S.offer.offerId }); }   // the server forgets the search: queued again on welcome
    if (S.screen === 'login') $('#login-err').textContent = CONFIG?.launcher ? `Server unreachable (${url}). Change it with Server…, or Play offline.` : `Server unreachable (${url}). Check the address below or in Options.`;
    else if (was !== false) toast('Lost connection to the server. Reconnecting…');
    setTimeout(connect, 2000);
  };
}
/** Once per connection: SOULCALIBUR VI runs here (the public server opens the chat only to accounts that have the game). */
function tellGame() {
  if (S.gameTold || !S.me || !['ready', 'loading', 'battle', 'training', 'creation', 'busy'].includes(S.game)) return;
  S.gameTold = true; send({ t: 'game.seen' });
}
/** A line in the launcher log (via the bridge): what the launcher sent or could not send to the lobby server. */
const uiLog = text => S.bridge?.send?.({ t: 'ui-log', text });
const send = m => {
  if (S.ws?.readyState === 1) { if (/^match\./.test(m.t)) uiLog(`sent ${m.t}${m.matchId ? ' ' + m.matchId : ''}`); return S.ws.send(JSON.stringify(m)); }
  uiLog(`not connected to the lobby: ${m.t} dropped`);
  return false;
};
function validServer(u) { try { const x = new URL(u); return /^wss?:$/.test(x.protocol) && !!x.hostname; } catch { return false; } }

// ---------- message handlers ----------
const H = {
  async hello(m) {
    S.roster = m.roster; S.gameTold = false;
    const ws = S.ws;
    if (m.nonce) {   // the public server only takes the official launcher (bridge/src/launcherproof.js)
      let proof = null; try { proof = (await (await fetch('/launcher-proof?nonce=' + encodeURIComponent(m.nonce))).json()).proof; } catch {}
      if (S.ws !== ws) return;
      send({ t: 'launcher.proof', proof });
    }
    if (S.token) send({ t: 'resume', token: S.token, version: CONFIG?.version, netcode: CONFIG?.netcode, caps: CAPS });
  },
  welcome(m) {
    setOffline(false);
    S.me = m.player; tellGame(); noteAvatars(m.player); setAvatarLobby(serverUrl()); setTimeout(() => syncMyPicture(S, serverUrl()), 500); S.token = m.token; if (m.filters) S.filters = m.filters; renderFilters(); saveToken(serverUrl(), m.token);
    $('.topbar').hidden = S.screen === 'title' || S.screen === 'login' || S.screen === 'firstrun'; renderMe();
    if (S.screen === 'login') go('home');
    renderTitle();
    // reconnected while a Rematch pick waits for the server: ask again (the server answers with match.rematched)
    if (S.series?.picked && S.start && S.series.done === S.start.matchId) send({ t: 'match.rematch', matchId: S.start.matchId, ...S.series.picked });
    if (S.rp) { S.search = null; renderSearch(); if (S.rp.run) rpSearchSoon(); return; }   // the search in Practice goes on
    const again = searchAgain(S.search), why = again && gameProblem();
    if (why && !(again.mode === 'ranked' && S.game === 'training')) { S.search = null; renderSearch(); toast(why); }
    else if (again?.mode === 'ranked') rankedSearch(again.ladder);
    else if (again) send({ t: 'mm.queue', mode: again.mode });
  },
  error(m) {
    if (m.code === 'unknown') {                      // the server does not know this message: it is older than this launcher
      toast(oldServerText(CONFIG?.version)); return;
    }
    if (S.match?.prepared && m.re === 'cs.lock') { pickByHand(); toast(m.message); return; }
    if (S.rp && m.re === 'mm.queue') { rpRefused(m); return; }
    if (S.search?.lost) { S.search = null; renderSearch(); }   // the search could not go on (cooldown, busy, signed out)
    if (m.code === 'outdated' || m.code === 'not_official') {   // too old, or not the released launcher
      // the link is always the Conventus releases page on GitHub (the bridge opens it), never an address the server sends:
      // any lobby, or anyone on an unencrypted link to it, could point players at a fake installer (review 2026-12-21)
      const msg = `${esc(m.message)}${S.bridge?.send ? ' <a href="#" data-releases>Download it here.</a>' : ''}`;
      if ($('#login-err')) { $('#login-err').innerHTML = msg; const a = $('#login-err [data-releases]'); if (a) a.onclick = e => { e.preventDefault(); S.bridge?.send?.({ t: 'releases-open' }); }; }
      toast(m.message);
      return;
    }
    if (m.code === 'update_required' || m.code === 'server_outdated') { S.guard.server = { code: m.code, message: m.message }; renderGuard(); toast(m.message); return; }
    if (m.code === 'cooldown') { const t = new Date(m.until); toast(`Ranked search is locked until ${t.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} after repeated disconnects.`); return; }
    if (m.code === 'bad_session') { clearToken(serverUrl()); S.search = null; renderSearch(); return; }
    if (S.screen === 'login') { $('#login-err').textContent = m.message; return; }
    if (S.series?.picked && S.start && S.series.done === S.start.matchId && (m.code === 'no_match' || m.code === 'bad_phase')) {
      S.bridge?.send?.({ t: 'leave-series' });               // the server will not record this rematch: stop it
      endSeries('self', 'refused');
      return;
    }
    toast(m.message);
  },
  kicked(m) { clearToken(serverUrl()); S.me = null; S.search = null; renderSearch(); $('.topbar').hidden = true; go('login'); toast(m.reason); },
  stats(m) {
    S.stats = m; renderMenuInfo();
    $('#presence').textContent = `${m.online} online · ${m.lobbies} lobbies · ${m.inMatch} matches in progress`;
  },
  profile(m) { noteAvatars(m.player); if (m.player.id === S.me?.id) { S.me = m.player; renderMe(); } },
  'lobby.list'(m) { S.lobbies = m.lobbies; renderLobbies(); },
  'lobby.state'(m) {
    const joined = S.lobby?.id !== m.lobby.id;
    S.lobby = m.lobby; noteAvatars(m.lobby?.members);
    if (joined) lobbyNet();
    if (S.screen !== 'lobby' && !S.match && (joined || S.screen !== 'friends')) { go('lobby'); drawLobbyChat(); }   // keep the lines: the history comes before this
    renderLobby();
  },
  'lobby.history'(m) { $('#chat-log').innerHTML = ''; S.lobbyChat = []; m.chat.forEach(addChat); },
  'lobby.chat'(m) { addChat(m); },
  'lobby.left'(m) { stopLobbyWatch(false); clearTimeout(S.lobbyNetTimer); S.lobby = null; S.lobbyChat = []; if (m.reason) toast(m.reason); go('browser'); },
  'lobby.challenged'(m) {
    $('#challenge-text').textContent = `${m.from.username} (${m.from.tier}) challenges you to a match.`;
    const d = $('#challenge-dialog'); d.showModal();
    $('#ch-yes').onclick = () => { d.close(); send({ t: 'lobby.answer', playerId: m.from.id, accept: true }); };
    $('#ch-no').onclick = () => { d.close(); send({ t: 'lobby.answer', playerId: m.from.id, accept: false }); };
  },
  'lobby.declined'(m) { toast(`${m.by.username} declined.`); },
  'mm.status'(m) {
    S.search = searchFromStatus(S.search, m, Date.now());
    if (!m.searching) { S.offer = null; renderOffer(); }
    if (m.reason === 'timeout') { toast('Search stopped: the match offer timed out.'); rpStopped('The search stopped: a match offer timed out.'); }
    renderSearch();
  },
  'mm.found'(m) {
    S.search = null; renderSearch();
    if ($('#screen-setup').open) $('#screen-setup').close();
    // a lobby's next match found us while the last one's after-battle overlay is still up (the rotation moved on):
    // close it (the game goes back to its main menu, from where the new match starts)
    if (S.series && S.start?.mode === 'lobby') { S.bridge?.send?.({ t: 'leave-series' }); S.series = null; }
    // the player searched from an open Practice: hide the game so character select (in this window) is in front;
    // the game comes back by itself when the battle starts
    if (CONFIG?.launcher && S.game === 'training') S.bridge?.send?.({ t: 'window', state: 'hide' });
    S.match = { id: m.matchId, mode: m.mode, ladder: m.ladder, side: m.side, opponent: m.opponent };
    S.locked = false; S.start = null; S.myCreation = null;
    S.cursor = 0;
    if (!S.stages?.length) fetch('/stages.json', { cache: 'no-store' }).then(r => r.json()).then(l => { S.stages = l; }).catch(() => {});
    if (S.rp && m.mode === 'ranked') { lockPrepared(m); return; }   // fighter and stage were chosen before the search
    S.rp = null;
    go('select');
    buildGrid();
    // over character select, and only drawn: the pick goes on under it (a key or pad press burns it sooner)
    burn.play({ alive: () => S.screen === 'select', onFire: () => sfx.play('fire', { force: true }) });
  },
  'cs.state'(m) {
    if (S.match?.prepared && m.matchId === S.match.id) {
      // a lobby server that lets the first player choose the stage: ours is known already
      if (m.stagePicker === S.me?.id && !m.stage && m.phase === 'select' && !S.match.stageSent) { S.match.stageSent = true; send({ t: 'cs.stage', matchId: S.match.id, stage: S.match.prepared.wish }); }
      return;
    }
    if (m.spectating) { S.spectate = m; if (S.screen !== 'select' && !S.match) { go('select'); buildGrid(); } }
    if (m.phase === 'connecting' && m.spectating) { renderSelect(m); return; }
    // a tournament match: the host's created-fighters setting decides the compass tile
    if (S.match && m.matchId === S.match.id && typeof m.allowCreations === 'boolean' && S.match.allowCreations !== m.allowCreations) {
      S.match.allowCreations = m.allowCreations; if (!S.locked && !S.look) { buildGrid(); markCursor(); }
    }
    renderSelect(m);
    if (S.match && m.matchId === S.match.id && !m.spectating) syncStageStep(m);
  },
  'match.start'(m) {
    S.start = m; S.series = null; S.rp = null; go('match'); renderVersus({ clouds: true }); startBridge(m);
    if (m.mode === 'ranked') sfx.speak(announcerLines(m, S.voice), { delay: 1.4 });   // the game's announcer, once the fire has burnt down
  },
  'match.peer'(m) { S.peer = m; S.bridge?.send?.({ ...m, t: 'peer' }); setStatus('Opponent found on the network. Linking…'); },
  'match.playing'() { setStatus('Fight! Play the match in SOULCALIBUR VI.'); renderMatchActions('playing'); },
  'match.result'(m) {
    if (['forfeit', 'no_contest', 'disputed'].includes(m.reason) && m.why !== 'creation') offerReport();
    const won = m.winner === S.me.id;
    let txt = m.reason === 'disputed' ? 'Results did not agree. The match was not counted.'
      : m.reason === 'forfeit' ? (won ? 'Your opponent left or lost their connection. You win by forfeit.' : 'You left the ranked match or lost your connection, and lost by forfeit.')
      : m.reason === 'no_contest' && m.why === 'creation' ? CREATION_FAILED
      : m.reason === 'no_contest' ? 'No contest: the match could not be finished. Nothing was counted.'
      : won ? 'Victory.' : 'Defeat.';
    if (m.deltas) {
      const d = m.deltas[S.me.id];
      const lv = m.player.ladders?.[m.ladder] ?? m.player;
      txt += ` ${m.ladder ? esc(LADDER_NAME[m.ladder]) + ': ' : ''}<span class="${d >= 0 ? 'delta-up' : 'delta-down'}">${d >= 0 ? '+' : ''}${esc(d)}</span> → ${esc(lv.rating)} (${esc(lv.rank ?? m.player.tier)})`;
    }
    const rc = m.rankChange;
    if (rc?.promoted) txt += ` · ${rankIcon(rc.to.name)}<b>Promoted to ${esc(rc.to.name)}</b>`;
    else if (rc?.demoted) txt += ` · Down to ${esc(rc.to.name)}`;
    if (rc?.unlocked?.length) txt += ` · New: ${rc.unlocked.map(x => esc(badgeName(x))).join(', ')}`;
    if (rc?.cooldownUntil) txt += ` · Ranked search locked until ${new Date(rc.cooldownUntil).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} (disconnects)`;
    if (rc) S.bridge?.send?.({ t: 'rank-change', rankChange: rc });
    S.me = m.player; renderMe();
    // a promotion: the rank-up screen, and out of matchmaking first (no search, no rematch series)
    const up = rankUpOf(m, S.me?.id, LADDER_NAME);
    if (up) S.rankUp = up;
    if (m.friendly) txt += ' <span class="hint">(friendly: ranked series rate their first 3 matches)</span>';
    if (S.leftSeries === m.matchId) { S.leftSeries = null; if (up) rankUpNow(); else toast(txt.replace(/<[^>]+>/g, '')); return; }   // left before the result came
    if (S.series && S.series.menu === m.matchId && S.start?.matchId === m.matchId) {
      if (m.reason === 'reported' && up) {
        // ranked up: no rematch. The series ends once the game's win animation is over (the opponent is told, as for
        // Leave), then the launcher is in front with the rank-up screen over the Ranked menu (endSeries)
        S.series.done = m.matchId; S.series.pendingPick = false; S.series.picked = null;
        setStatus(txt, true); renderMatchActions('waiting');
        S.bridge?.send?.({ t: 'leave-series', afterWin: true, reason: 'rankup' });
        clearTimeout(S.rankUpWait);
        // a bridge that never answers (an older one, the overlay already gone): end the series here
        S.rankUpWait = setTimeout(() => { if (S.rankUp === up && S.series && S.start?.matchId === m.matchId) { S.bridge?.send?.({ t: 'leave-series', reason: 'rankup' }); endSeries('self', 'rankup'); } }, 12000);
        return;
      }
      if (m.reason === 'reported') {
        // in-game rematch: the game stays on its after-battle menu; the bridge keeps the link to the opponent
        S.series.done = m.matchId;
        S.bridge?.send?.({ t: 'pb-opts', matchId: m.matchId, ...pbOptions(m) });   // lobby: rematch allowed? set score
        setStatus(txt + '<br><span class="hint">' + (S.series.picked ? 'Starting the next fight…'
          : m.canRematch === false ? 'Back to the lobby when the game is done.' : 'Choose in the game: Rematch, Change character, Change stage, or Leave.') + '</span>', true);
        renderMatchActions('waiting');
        if (S.series.pendingPick) { S.series.pendingPick = false; send({ t: 'match.rematch', matchId: m.matchId, ...S.series.picked }); }
        return;
      }
      S.series = null;                    // disputed / forfeit / no contest: no rematch on top of that; show it (the bridge
    }                                     // ends the match below; the opponent's bridge sees the link go and ends too)
    if (leavesForMenu(m.reason, won)) {
      // the opponent is gone: nothing left to choose here, back to the mode's menu with the result as a note
      S.bridge?.send?.({ t: 'end', shown: txt.replace(/<[^>]+>/g, '') });
      return toModeMenu(txt.replace(/<[^>]+>/g, ''));
    }
    setStatus(txt, true);
    renderMatchActions('done');
    // a result that was not counted: the game shows why for a moment instead of a hard cut to the launcher
    S.bridge?.send?.(m.reason === 'reported' ? { t: 'end' } : { t: 'end', shown: txt.replace(/<[^>]+>/g, '') });
    if (up) rankUpNow();
  },
  'match.rematched'(m) {
    if (!S.start || !S.series) return;
    if (m.from !== S.start.matchId) return;                   // a duplicate (e.g. the resend after a reconnect)
    S.series.prev = m.from;
    if (m.kind === 'change') {
      // new stage / characters: the bridge reloads the battle like a new match (same series)
      const seriesId = S.series.seriesId;
      S.start = { t: 'match.start', matchId: m.matchId, mode: m.mode, ladder: m.ladder ?? S.start.ladder, side: m.side, seed: m.seed, stage: m.stage, key: m.key,
        udp: m.udp, players: m.players, seriesId, round: m.round, rated: m.rated };
      renderVersus();
      startBridge(S.start);
      setStatus(`Loading the next fight…${m.rated === false ? ' (friendly: ranked series rate their first 3 matches)' : ''}`);
      return;
    }
    S.start = { ...S.start, matchId: m.matchId };
    S.series.round = m.round; S.series.done = null; S.series.picked = false; S.series.menu = null;
    S.bridge?.send?.({ t: 'rematch-go', matchId: m.matchId });   // the bridge counts the fight only once confirmed
    setStatus(`Rematch ${m.round}: fight!${m.rated === false ? ' (friendly: ranked series rate their first 3 matches)' : ''}`);
    renderMatchActions('waiting');
  },
  'match.rematch_off'(m) {
    // the opponent never picked Rematch (or left): end the series here too, the games must not fight unrecorded
    if (!S.series || S.series.done !== m.matchId) return;
    S.bridge?.send?.({ t: 'leave-series' });
    endSeries('opponent', m.reason === 'timeout' ? 'timeout' : 'left');
  },
  'match.aborted'(m) {
    const why = { opponent_left: 'Your opponent left.', connect_timeout: 'Could not link with your opponent in time.' }[m.reason] ?? 'Match cancelled.';
    if (S.match?.prepared && !S.start && S.rp && S.game === 'training') {   // before the fight: Practice still runs, on with the search
      S.match = null; S.bridge?.send?.({ t: 'window', state: 'show' });
      go('training'); showPracticeOn(); toast(`${why} Searching again…`); if (S.rp.run) rpSearchSoon();
      return;
    }
    S.bridge?.send?.({ t: 'end' });
    if (S.screen === 'select' || S.screen === 'match' || S.match?.prepared) toModeMenu(why);
    else toast(why);
  },
  leaderboard(m) {
    S.lbTop = { ...S.lbTop, [m.ladder ?? 'purist']: m.top[0] }; renderMenuInfo();
    if (S.screen !== 'leaderboard') return;
    if (m.ladder && m.ladder !== (S.lbLadder ?? 'purist')) return;   // an answer for the other tab
    $('#lb-rows').innerHTML = m.top.map(p => `<tr data-player="${esc(p.id)}" data-name="${esc(p.username)}"><td>${esc(p.rank)}</td><td>${playerLink(p.id, p.username)}</td><td class="tier">${rankIcon(p.rankName ?? p.tier)}${esc(p.rankName ?? p.tier)} ${badgeHtml(p.shownBadges)}</td><td>${esc(p.rating)}</td><td>${esc(p.wins)}–${esc(p.losses)}</td></tr>`).join('');
    $('#lb-empty').hidden = m.top.length > 0;
    if (S.screen === 'leaderboard' && S.lbFresh && !$('dialog[open]')) focusPage($('#lb-tabs .is-on')) || $('#screen-leaderboard .back').focus();   // the first row, once it is there
    S.lbFresh = false;
  },
  logged_out() {},
};

// ---------- navigation ----------
const SCREEN_HOOKS = {};
// the menu item last pressed on each screen, until that screen shows again; a fresh start from Home forgets the rest
const openedBy = {};
document.addEventListener('click', e => {
  const item = e.target.closest('.menu-item'); if (!item) return;
  if (S.screen === 'home') for (const k in openedBy) delete openedBy[k];
  openedBy[S.screen] = item;
}, true);
function onScreen(name, fn) { SCREEN_HOOKS[name] = fn; }
function go(name) {
  if (S.offline && name === 'casual') name = 'home';           // offline: Practice returns to the offline menu
  if (S.series && S.screen === 'match' && name !== 'match' && S.start) {
    const left = S.series; S.series = null;                     // e.g. the top bar: leave the series for both players
    S.bridge?.send?.({ t: 'leave-series' });
    if (left.done === S.start.matchId) send({ t: 'match.rematch_cancel', matchId: S.start.matchId });
    S.match = null; S.start = null;
  }
  if (name !== 'select' && S.look) { S.look = null; renderLook(); }   // e.g. the select timer ran out while choosing a colour
  if (name !== 'match') sfx.stopSpeaking();
  if (name !== S.screen) pp?.close();                          // a player's profile page is over the screen it was opened on
  S.screen = name; document.body.dataset.screen = name;
  $$('.screen').forEach(s => { s.hidden = s.id !== 'screen-' + name; });
  if (name === 'browser') send({ t: 'lobby.list' });
  if (name === 'ranked') for (const ladder of ['purist', 'nhb']) send({ t: 'leaderboard', ladder });
  renderMenuInfo();
  if (name === 'leaderboard') S.lbFresh = true, send({ t: 'leaderboard', ladder: S.lbLadder ?? 'purist' });
  if (name === 'ranked') renderFilters();
  if (name === 'home') { send({ t: 'profile' }); renderMe(); }
  if (name === 'options') { renderOptions(); if (CONFIG?.launcher) { healthBars.render(); downloads.render(); } }   // once per visit: a redraw would drop its message
  if (name === 'home') setTimeout(offerScreenSetup, 600);       // a new screen: its setup, once the menu stands
  if (name === 'title') renderTitle();
  SCREEN_HOOKS[name]?.();
  $('.topbar').hidden = !S.me || name === 'title' || name === 'login' || name === 'firstrun';
  const back = openedBy[name]; delete openedBy[name];           // coming back to a menu: the item that was opened from it
  setTimeout(() => (back?.offsetParent && !back.disabled ? back
    : $$(`#screen-${name} .menu-item:not([disabled]), #screen-${name} #press-start`).find(x => x.offsetParent) ?? ($(`#screen-${name} .back`) ? firstOption(focusables().filter(x => x.closest('.screen'))) : $(`#screen-${name} [data-autofocus]`)))?.focus({ preventScroll: true }), 0);
  if (name !== 'select' && name !== 'match') S.spectate = null;
  if (S.match) S.watchStop?.();                           // a match of my own: the watch view (tournament.js) ends
  renderHints();
}

// the top bar's Friends button: its Back returns to the screen it was opened from, with the button highlighted again
let friendsFrom = 'home';
$('#friends-btn').onclick = () => {
  if (S.screen === 'friends') return;
  friendsFrom = S.screen; $('#friends-back').textContent = friendsFrom === 'home' ? '‹ Menu' : friendsFrom === 'lobby' ? '‹ Lobby' : '‹ Back';
  go('friends');
};
$('#friends-back').onclick = () => { const to = friendsFrom === 'lobby' && !S.lobby ? 'browser' : friendsFrom; openedBy[to] = $('#friends-btn'); go(to); };

document.addEventListener('click', e => {
  const g = e.target.closest('[data-go]'); if (g) go(g.dataset.go);
  const q = e.target.closest('[data-queue]');
  if (q?.dataset.queue === 'ranked') openFilters(q.dataset.ladder);
  else if (q) { const why = gameProblem(); if (why) toast(why); else send({ t: 'mm.queue', mode: q.dataset.queue }); }
});

// ---------- login ----------
let loginMode = 'login';
$$('#screen-login .tab').forEach(t => t.onclick = () => {
  loginMode = t.dataset.mode;
  $$('#screen-login .tab').forEach(x => { x.classList.toggle('is-on', x === t); x.setAttribute('aria-selected', x === t); });
  $('#login-submit').textContent = loginMode === 'login' ? 'Log in' : 'Create account';
  $('#login-form [name=password]').autocomplete = loginMode === 'login' ? 'current-password' : 'new-password';
  $('#login-err').textContent = '';
});
$('#login-form').onsubmit = e => {
  e.preventDefault();
  const f = new FormData(e.target);
  const srv = String(f.get('server')).trim();
  if (srv && !validServer(srv)) { $('#login-err').textContent = 'The server address must look like ws://host:7460/ws.'; return; }
  if (srv && srv !== serverUrl()) { localStorage.setItem('sc6.server', srv); S.ws?.close(); connect(); setTimeout(() => $('#login-form').requestSubmit(), 600); return; }
  $('#login-err').textContent = '';
  send({ t: loginMode, username: f.get('username'), password: f.get('password'), version: CONFIG?.version, netcode: CONFIG?.netcode, caps: CAPS });
};

function logout(tell = true) {
  if (tell) send({ t: 'logout' });
  clearToken(serverUrl()); S.me = null; S.lobby = null; S.match = null;
  $('.topbar').hidden = true; go('title');
}

/** The panel beside the menu: about the item highlighted now, else the last one (menu-info.js). */
function renderMenuInfo(el = document.activeElement) {
  const scr = $(`#screen-${S.screen}`), box = scr?.querySelector('.menu-info'); if (!box) return;
  const items = [...scr.querySelectorAll('[data-info]')].filter(x => x.offsetParent);
  const key = (items.includes(el) ? el : items.find(x => x.dataset.info === box.dataset.key) ?? items[0])?.dataset.info; if (!key) return;
  const img = box.querySelector('img'), html = menuInfoHtml(key, { stats: S.stats, ladders: S.me?.ladders, top: S.lbTop }, { esc, rankIcon }), text = box.querySelector('.mi-text');
  if (box.dataset.key !== key) { box.dataset.key = key; img.src = menuPic(key); for (const x of [img, text]) { x.classList.remove('mi-in'); void x.offsetWidth; x.classList.add('mi-in'); } }
  if (text.innerHTML !== html) text.innerHTML = html;
}
document.addEventListener('focusin', e => { if (e.target.dataset?.info) renderMenuInfo(e.target); });
function renderMe() {
  renderMenuInfo();
  const p = S.me; if (!p) return;
  $('#me-plate').innerHTML = `${avatarHtml(p, 'sm')}<b>${esc(p.username)}</b> ${badgeHtml(p.shownBadges)}<small>${esc(p.id)} · ${esc(p.rank ?? p.tier)} ${esc(p.rating)}</small>`;
  const titles = p.titles ?? [], badges = p.badges ?? [];
  $('#profile-card').innerHTML = `
    <div class="pid-row">${avatarHtml(p, 'lg')}<div><div class="pname">${esc(p.username)}${p.shownTitle ? ` <small class="title">${esc(badgeName(p.shownTitle))}</small>` : ''}</div>
      <div class="pid" title="Your permanent player ID: share it so friends can find you">${esc(p.id)}</div></div></div>
    <dl class="prof-rows">
      <dt>Record</dt><dd>${esc(p.wins)} – ${esc(p.losses)}${p.casualGames ? ` <small>· ${esc(p.casualGames)} casual</small>` : ''}</dd>
      <dt>Reliability</dt><dd>${p.reliability == null ? '<small>no ranked games</small>' : `${esc(p.reliability)}%`}</dd>
      ${['purist', 'nhb'].map(k => { const l = p.ladders?.[k]; return l ? `
      <dt class="lad">${esc(LADDER_NAME[k])}</dt><dd class="prank">${rankIcon(l.rank)}<span>${esc(l.rank)} <b>${esc(l.rating)}</b>${l.rankedGames < 20 && !l.placement ? ' <small>provisional</small>' : ''}
        <small>${esc(l.wins)} – ${esc(l.losses)}${l.peakRankName && l.peakRankName !== l.rank && !l.placement ? ` · best ${esc(l.peakRankName)}` : ''}</small></span></dd>` : ''; }).join('')}
    </dl>
    ${titles.length ? `<label class="pick-title"><span>Shown title</span><select id="pick-title"><option value="">None</option>${titles.map(t => `<option value="${esc(t)}"${t === p.shownTitle ? ' selected' : ''}>${esc(badgeName(t))}</option>`).join('')}</select></label>
    <fieldset class="pick-badges"><legend>Shown badges (up to 3)</legend>${badges.map(b => `<label class="check" title="${esc(badgeName(b))}"><input type="checkbox" aria-label="${esc(badgeName(b))}" value="${esc(b)}"${(p.shownBadges ?? []).includes(b) ? ' checked' : ''}> ${badgeHtml([b])}</label>`).join('')}</fieldset>`
      : '<p class="hint">Titles and badges unlock as you rank up in ranked play.</p>'}
    <div class="row"><button class="btn btn-gilt" id="view-my-profile" type="button">View my profile</button><button class="btn" id="logout">Log out</button></div>`;
  $('#logout').onclick = () => logout();
  $('#view-my-profile').onclick = () => pp?.open(p.id, p.username);
  const pt = $('#pick-title');
  if (pt) pt.onchange = () => send({ t: 'profile.set', shownTitle: pt.value || null });
  for (const cb of document.querySelectorAll('.pick-badges input')) cb.onchange = () => {
    const on = [...document.querySelectorAll('.pick-badges input:checked')].map(x => x.value);
    if (on.length > 3) { cb.checked = false; toast('Up to 3 badges.'); return; }
    send({ t: 'profile.set', shownBadges: on });
  };
}
$('#me-plate').onclick = () => go('home');

// ---------- lobby browser ----------
function renderLobbies() {
  const f = $('#lobby-filter').value.toLowerCase();
  const rows = S.lobbies.filter(l => !f || l.name.toLowerCase().includes(f) || (l.host.username ?? '').toLowerCase().includes(f));
  $('#lobby-rows').innerHTML = rows.map(l => `
    <tr>
      <td>${esc(l.name)}${l.locked ? '<span class="lock" title="Password">◆ locked</span>' : ''}</td>
      <td>${esc(l.host.username ?? '')}</td><td>${esc(l.region)}</td>
      <td>${esc(l.players)} / ${esc(l.maxPlayers)}${l.spectators ? ` · ${esc(l.spectators)} watching` : ''}</td>
      <td>${l.inMatch ? 'Match in progress' : 'Waiting'}</td>
      <td>${l.players >= l.maxPlayers
        ? `<button class="btn" data-join="${esc(l.id)}" data-locked="${!!l.locked}" data-spectate="true" title="Fighter seats are full: join to watch">Watch</button>`
        : `<button class="btn" data-join="${esc(l.id)}" data-locked="${!!l.locked}">Join</button>`}</td>
    </tr>`).join('');
  $('#lobby-empty').hidden = rows.length > 0;
}
$('#lobby-filter').oninput = renderLobbies;
$('#refresh-lobbies').onclick = () => send({ t: 'lobby.list' });
$('#lobby-rows').onclick = e => {
  const b = e.target.closest('[data-join]'); if (!b) return;
  const spectate = b.dataset.spectate === 'true' || undefined;   // spectators don't take a fighter's seat
  if (b.dataset.locked !== 'true') return send({ t: 'lobby.join', lobbyId: b.dataset.join, spectate });
  // a locked lobby: its password in a dialog (the browser's own prompt can't be used with a controller)
  const d = $('#join-dialog'); d.dataset.lobby = b.dataset.join; d.dataset.spectate = spectate ? 'true' : ''; $('#join-form').reset(); d.showModal(); $('#join-form [name=password]').focus();
};
$('#join-dialog').onclose = () => {
  const d = $('#join-dialog');
  if (d.returnValue === 'ok') send({ t: 'lobby.join', lobbyId: d.dataset.lobby, password: $('#join-form [name=password]').value, spectate: d.dataset.spectate === 'true' || undefined });
  $('#join-form').reset();
};
$('#open-create').onclick = () => $('#create-dialog').showModal();
$('#create-dialog').onclose = () => {
  if ($('#create-dialog').returnValue !== 'ok') return;
  const f = new FormData($('#create-form'));
  send({ t: 'lobby.create', name: f.get('name'), maxPlayers: Number(f.get('maxPlayers')), firstTo: Number(f.get('firstTo') || 1), region: f.get('region'), password: f.get('password') || undefined });
  $('#create-form').reset();
};
setInterval(() => { if (S.screen === 'browser') send({ t: 'lobby.list' }); }, 5000);

// ---------- lobby room ----------
function renderLobby() {
  const l = S.lobby; if (!l) return;
  $('#lobby-name').textContent = l.name;
  const iAmHost = l.host.id === S.me.id;
  const ft = l.firstTo ?? 1;
  $('#lobby-meta').textContent = `${l.region} · ${l.members.length - (l.watching ?? []).length}/${l.maxPlayers}${(l.watching ?? []).length ? ` · ${(l.watching ?? []).length} watching` : ''}${iAmHost ? '' : ` · First to ${ft}`}${l.locked ? ' · locked' : ''}`;
  $('#lobby-ft').hidden = !iAmHost;
  if (document.activeElement !== $('#lobby-ft')) $('#lobby-ft').value = String(ft);
  const me = l.members.find(m => m.id === S.me.id), meBusy = !!me?.playing;
  // right side, top: who is looking to fight (challenge them); bottom: who is not searching (the fights, then chatters)
  const canChallenge = m => m.id !== S.me.id && m.looking && !meBusy, canKick = m => iAmHost && m.id !== S.me.id;
  const row = m => `
    <li class="member" data-player="${esc(m.id)}" data-name="${esc(m.username)}">
      <div class="mrow">${avatarHtml(m, 'sm')}<span class="nm">${playerLink(m.id, m.username)}${m.id === S.me.id ? ' <span class="host">you</span>' : ''}${m.host ? ' <span class="host">host</span>' : ''}<small>${rankIcon(m.tier)}${esc(m.tier)} · ${esc(m.rating)}</small></span>
        ${(n => `<span class="net" data-bars="${n.bars}" title="${esc(n.title)}"><i class="sig"><b></b><b></b><b></b><b></b></i>${esc(n.text)}</span>`)(netBadge(m.ping, m.ctype))}</div>
      ${canChallenge(m) || canKick(m) ? `<div class="mrow"><span class="lstat"></span>
        ${canChallenge(m) ? `<button class="btn" data-challenge="${esc(m.id)}">Challenge</button>` : ''}
        ${canKick(m) ? `<button class="btn" data-kick="${esc(m.id)}" title="Remove from lobby">✕</button>` : ''}</div>` : ''}
    </li>`;
  const lookers = l.members.filter(m => !m.playing && m.looking), chatters = l.members.filter(m => !m.playing && !m.looking);
  $('#member-list').innerHTML = lookers.length ? lookers.map(row).join('') : '<li class="hint">Nobody is looking to fight. Join the list so others can challenge you.</li>';
  $('#idle-list').innerHTML = chatters.map(row).join('');
  const name = id => l.members.find(m => m.id === id)?.username ?? '?';
  // the fights running in the lobby (any number at once), each with its set score and a Watch button
  const watching = (l.watching ?? []).includes(S.me.id);
  if (!watching) S.lobbyWatchMid = null;
  const ms = l.matches ?? [];
  $('#lobby-matches').innerHTML = ms.length ? ms.map(m => {
    const [a, b] = m.players, ft = m.set?.firstTo ?? 1, w = m.set?.wins ?? {};
    const score = ft > 1 ? ` <small>${esc(w[a] ?? 0)}-${esc(w[b] ?? 0)} · First to ${esc(ft)}</small>` : '';
    const mine = m.players.includes(S.me.id), on = watching && S.lobbyWatchMid === m.id;
    return `<li class="lmatch"><span class="nm">${esc(name(a))} <i>vs</i> ${esc(name(b))}${score}</span>${mine ? '<span class="hint">Your fight</span>' : `<button class="btn wide" type="button" data-watch="${esc(m.id)}">${on ? 'Stop watching' : 'Watch'}</button>`}</li>`;
  }).join('') : '';
  if (!ms.length && !chatters.length) $('#idle-list').innerHTML = '<li class="hint">Nobody else here.</li>';
  const looking = !!me?.looking;
  $('#toggle-queue').textContent = looking ? 'Leave the list' : 'Join the list';
  $('#toggle-queue').setAttribute('aria-pressed', String(looking));
  $('#toggle-queue').classList.toggle('btn-gilt', !looking);
  $('#lobby-watch').hidden = !watching;
  if (S.watch?.kind === 'lobby') S.watch.refresh();               // the other fights in the strip under the game
  checkLobbyWatchOver();
}
$('#member-list').onclick = $('#idle-list').onclick = e => {
  const c = e.target.closest('[data-challenge]'); if (c) { send({ t: 'lobby.challenge', playerId: c.dataset.challenge }); toast('Challenge sent.'); }
  const k = e.target.closest('[data-kick]'); if (k) send({ t: 'lobby.kick', playerId: k.dataset.kick });
};
$('#toggle-queue').onclick = () => send({ t: 'lobby.looking', on: !S.lobby.members.find(m => m.id === S.me.id)?.looking });
$('#lobby-matches').onclick = e => {
  const w = e.target.closest('[data-watch]'); if (!w) return;
  const mid = w.dataset.watch;
  if ((S.lobby?.watching ?? []).includes(S.me.id) && S.lobbyWatchMid === mid) return stopLobbyWatch(true);
  lobbyWatch(mid);
};
/** Watch one of the lobby's fights (its Watch button, or the strip under the game while watching another). */
function lobbyWatch(mid) {
  if (!S.bridge?.live) { toast('Start SOULCALIBUR VI with the Conventus mod to watch the fights in the game.'); return; }
  if (S.watch?.kind === 'lobby') { S.watch.stop(); S.bridge?.send?.({ t: 'spectate-end' }); }
  lobbyFights.clear();
  S.lobbyWatchMid = mid;
  S.lobbyWatchPair = (S.lobby?.matches ?? []).find(x => x.id === mid)?.players ?? null;   // whose fight (a rematch gets a new id)
  S.lobbySpecEndAt = null;
  send({ t: 'lobby.watch', on: true, matchId: mid });
  toast('Watching in the game, a little behind the players.');
}
$('#lobby-ft').onchange = e => send({ t: 'lobby.settings', firstTo: Number(e.target.value) });   // host: set length
$('#leave-lobby').onclick = () => send({ t: 'lobby.leave' });
// ---------- lobby watch: the lobby's fights replayed in my game, the lobby chat in the watch column (watch.js) ----------
$('#lobby-watch').onclick = () => stopLobbyWatch(true);
let lobbySpecTimer = null, lobbySpec = null;
const lobbyFights = fightQueue();                  // the fight on screen and the rematches that wait for it
const lobbyWatchSrc = {
  kind: 'lobby', placeholder: 'Say something to the lobby', widget: true, allowSide: true,
  bar: () => lobbyWatchBar(lobbySpec), seq: () => S.lobbyChatSeq ?? 0,
  // a result the replay has not reached yet stays out of the column
  chatHtml: () => (S.lobbyChat ?? []).filter(c => !(c.heldFor && lobbyFights.holds(c.heldFor))).map(c => c.system ? `<p class="chat-line sys">${esc(c.text)}</p>` : `<p class="chat-line"><b>${esc(c.name)}</b> ${esc(chatText(c.text))}</p>`).join(''),
  sendChat: text => send({ t: 'lobby.chat', text }),
  stop: () => stopLobbyWatch(true),
  // the lobby's other fights, for the strip under the game
  others: () => {
    const l = S.lobby, pair = S.lobbyWatchPair ?? [];
    const name = id => l?.members.find(m => m.id === id)?.username ?? '?';
    return (l?.matches ?? []).filter(m => !(pair.length && m.players.includes(pair[0]) && m.players.includes(pair[1])) && !m.players.includes(S.me.id))
      .map(m => ({ id: m.id, a: name(m.players[0]), b: name(m.players[1]) }));
  },
  watchOther: mid => lobbyWatch(mid),
  // the VS screen while the watched fight loads: the two fighters of the sp.start
  paintVs: () => {
    // the fight's stage behind the VS (none for Random or a stage without art)
    renderVsStage($('#wvs-stage'), lobbySpec?.stage);
    for (const p of lobbySpec?.players ?? []) {
      if (p.side !== 1 && p.side !== 2) continue;
      $(`#wvs-p${p.side}-char`).textContent = p.char === 'creation' && p.creation?.name ? p.creation.name : nameOf(p.char);
      $(`#wvs-p${p.side}`).innerHTML = avatarHtml(p, 'md') + esc(p.username ?? p.name ?? '');
      renderVsArt($(`#wvs-p${p.side}-art`), p);
    }
  },
};
/** Stop watching the lobby's fights (tell = also tell the server, which stops sending the next ones). */
function stopLobbyWatch(tell) {
  clearTimeout(lobbySpecTimer);
  lobbyFights.clear();
  if (tell && S.lobby) send({ t: 'lobby.watch', on: false });
  S.lobbyWatchMid = null;
  if (S.watch?.kind === 'lobby') { S.watch.stop(); S.bridge?.send?.({ t: 'spectate-end' }); }
  lobbySpec = null;
}
/** The replay has played out and the watched fight's players are no longer fighting each other (the set is over, no
 *  rematch): stop watching by itself. Called on spec-done and on every lobby update. */
function checkLobbyWatchOver() {
  if (S.watch?.kind !== 'lobby' || S.lobbySpecEndAt == null || !S.lobbyWatchPair?.length) return;
  const [a, b] = S.lobbyWatchPair;
  if ((S.lobby?.matches ?? []).some(x => x.players.includes(a) && x.players.includes(b))) return;   // rematch on the way
  watchOver('The fight is over.');
}
function watchOver(text) {
  if (S.watch?.kind !== 'lobby') return;
  stopLobbyWatch(true);
  S.lobbySpecEndAt = null; S.lobbyWatchPair = null;
  if (S.lobby) renderLobby();
  toast(text);
}
S.onLobbySpec = (what, m) => {
  if (what === 'wait') return toast('This fight is already well under way. You will watch from the next one.');
  if (what === 'end') {   // over for the players; the replay is behind them: the bridge says when it has played out
    if (lobbyFights.end(m.matchId)) S.bridge?.send?.({ t: 'spec-final', matchId: m.matchId });
    return;
  }
  if (what === 'done') {  // played out: the rematch that waited, or wait a minute for one, or stop once the fight is gone
    if (playNextLobbyFight()) return;
    clearTimeout(lobbySpecTimer);
    S.lobbySpecEndAt = Date.now();
    lobbySpecTimer = setTimeout(() => watchOver('The fight is over.'), 60_000);
    S.watch?.refresh();                               // the result line may show now
    checkLobbyWatchOver();
    return;
  }
  if (S.match || !S.lobby || m.lobbyId !== S.lobby.id) return;
  if (!S.bridge?.live) { toast('Start SOULCALIBUR VI with the Conventus mod to watch the fight in the game.'); return; }
  const ids = (m.players ?? []).map(p => p?.id ?? p);
  const follows = S.watch?.kind === 'lobby' && ids.length === 2 && ids.every(id => S.lobbyWatchPair?.includes(id));
  if (lobbyFights.offer(m.matchId, m, follows) === 'play') playLobbyFight(m);
};
/** The rematch that waited for the replay on screen starts now (false = none waits). */
function playNextLobbyFight() {
  const nx = lobbyFights.take();
  if (!nx) return false;
  playLobbyFight(nx.msg);
  if (nx.over) S.bridge?.send?.({ t: 'spec-final', matchId: nx.id });
  return true;
}
function playLobbyFight(m) {
  clearTimeout(lobbySpecTimer);
  lobbySpec = m;
  S.lobbySpecEndAt = null;
  S.lobbyWatchPair = (m.players ?? []).map(p => p?.id ?? p);
  S.bridge.send({ ...m, t: 'spectate', me: S.me.id, rendezvous: srvRendezvous() });
  S.watch?.start(lobbyWatchSrc);
}
$('#chat-form').onsubmit = e => { e.preventDefault(); const t = $('#chat-text'); if (t.value.trim()) send({ t: 'lobby.chat', text: t.value }); t.value = ''; };

function addChat(m) {
  if (m.system && S.watch?.kind === 'lobby' && lobbySpec) {          // who won, before the replay gets there
    const [a, b] = (lobbySpec.players ?? []).map(p => p?.username ?? p?.name);
    if (isResultOf(m.text, a, b)) m.heldFor = lobbyFights.last();
  }
  S.lobbyChat = [...(S.lobbyChat ?? []), m].slice(-50); S.lobbyChatSeq = (S.lobbyChatSeq ?? 0) + 1;
  if (S.watch?.kind === 'lobby') S.watch.refresh();
  const log = $('#chat-log');
  const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
  log.append(chatLine(m));
  if (atBottom) log.scrollTop = log.scrollHeight;
}
/** One lobby chat line (players' words through the chat filter, Options > Launcher). */
function chatLine(m) {
  const p = document.createElement('p');
  const time = new Date(m.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (m.system) { p.className = 'chat-line sys'; p.textContent = m.text; }
  else {
    p.className = 'chat-line' + (m.from === S.me?.id ? ' me' : '');
    p.innerHTML = `${avatarHtml({ id: m.from, name: m.name }, 'sm')}<b>${pp?.nameSpan(m.from, m.name) ?? esc(m.name)}</b>${esc(chatText(m.text))}<time>${time}</time>`;
  }
  return p;
}
function drawLobbyChat() {
  const log = $('#chat-log');
  log.replaceChildren(...(S.lobbyChat ?? []).map(chatLine)); log.scrollTop = log.scrollHeight;
}
/** The filter was switched: every open chat shows the lines again (lobby, watch column, tournament). */
function rerenderChats() {
  drawLobbyChat();
  S.watch?.refresh();
  S.onChatFilter?.();
}

// ---------- searching ----------
function renderSearch() {
  if (S.rp) S.bridge?.send?.({ t: 'search-state', on: !!S.search && !S.search.lost });   // the game's turning compass
  $('#searching').hidden = !S.search;
  if (S.search) $('#search-mode').textContent = S.search.mode === 'ranked' ? `Searching: ${LADDER_NAME[S.search.ladder] ?? LADDER_NAME.purist}${S.game === 'training' ? ' (in Practice)' : ''}` : 'Searching for a casual match';
}
setInterval(() => {
  if (!S.search) return;
  if (S.search.lost) { $('#search-time').textContent = 'Reconnecting…'; return; }
  const s = Math.floor((Date.now() - S.search.since) / 1000);
  $('#search-time').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} · ${S.stats?.queued?.[S.search.ladder ?? S.search.mode] ?? S.stats?.queued?.[S.search.mode] ?? 1} searching`;
}, 500);
/** Stops the search; without a connection there is nothing to tell the server, it has forgotten the search already. */
function cancelSearch() {
  if (S.rp?.run) rpStopped('The search was stopped in the launcher.');
  if (S.search?.lost) { S.search = null; renderSearch(); }
  send({ t: 'mm.cancel' });
}
$('#cancel-search').onclick = cancelSearch;


// ---------- Send report (pre-alpha): the bridge collects the mod's logs; nothing leaves without the Send click ----------
function openReport() {
  if (!S.bridge?.live) { toast('Send report needs the launcher (the game bridge is not running).'); return; }
  if (!S.token) { toast('Log in first, then send the report.'); return; }
  $('#report-files').innerHTML = '<li>Collecting...</li>'; $('#report-status').textContent = ''; $('#report-send').disabled = true;
  $('#report-dialog').showModal();
  S.bridge.send({ t: 'report-preview' });
}
$('#report-btn').onclick = openReport;
$('#report-home').onclick = openReport;
$('#report-cancel').onclick = () => $('#report-dialog').close();
$('#report-send').onclick = () => {
  $('#report-send').disabled = true; $('#report-status').textContent = 'Sending...';
  S.bridge?.send?.({ t: 'report', note: $('#report-note').value, playerId: S.me?.id ?? '', token: S.token, lobby: serverUrl() });
};
/** After a match that went wrong: offer the report once (never sent by itself). */
function offerReport() {
  if (!CONFIG?.launcher || S.reportOffered === S.start?.matchId) return;
  S.reportOffered = S.start?.matchId;
  toast('Something went wrong. Options > Send report sends the mod logs to the developers.');
}

// ---------- ranked: search filters, test link + match offer relays (ranked mode design 2026-11-26) ----------
const FILTER_CHOICES = {
  minBars: [[0, 'Any'], [1, '1 bar and up'], [2, '2 bars and up'], [3, '3 bars and up'], [4, '4 bars only']],
  ctype: [['any', 'Any'], ['wired', 'Wired only'], ['wifi', 'Wi-Fi only']],
  maxPing: [[0, 'Any'], ...[60, 80, 100, 120, 150, 200, 250, 300].map(v => [v, `${v} ms`])],
  rankUp: [[0, 'My rank and below'], ...[1, 2, 3, 4, 5].map(v => [v, `Up to ${v} rank${v > 1 ? 's' : ''} above mine`])],
};
const DEFAULT_FILTERS = { minBars: 0, ctype: 'any', maxPing: 0, rankUp: 5 };
const BADGE_LABELS = { wins100: '100 Wins', streak10: '10-win streak', clean50: '50 clean matches', top10: 'Top 10' };
const badgeName = id => (id?.startsWith('tier:') ? id.slice(5) : BADGE_LABELS[id] ?? id);
const badgeHtml = ids => (ids ?? []).map(b => `<span class="badge ${b.startsWith('tier:') ? 'tier' : 'ms'}" title="${esc(badgeName(b))}">${esc(badgeName(b).slice(0, 2))}</span>`).join('');
function renderFilters() {
  const f = { ...DEFAULT_FILTERS, ...(S.filters ?? {}) };
  for (const b of document.querySelectorAll('[data-filter]')) {
    const k = b.dataset.filter;
    b.querySelector('span').textContent = (FILTER_CHOICES[k].find(([v]) => v === f[k]) ?? FILTER_CHOICES[k][0])[1];
  }
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-filter]'); if (!b) return;
  const k = b.dataset.filter, list = FILTER_CHOICES[k];
  const f = S.filters = { ...DEFAULT_FILTERS, ...(S.filters ?? {}) };
  const i = list.findIndex(([v]) => v === f[k]);
  f[k] = list[(i + 1) % list.length][0];
  renderFilters();
});
/** In a lobby: your ping to the lobby server and wired / Wi-Fi for the member list (now, then every 20 s; not mid-match,
 *  where the round trips would compete with the game). */
async function lobbyNet() {
  clearTimeout(S.lobbyNetTimer);
  if (!S.lobby) return;
  if (!S.match && !S.onPong) { const ms = await measureHubRtt(); if (S.lobby && ms > 0) send({ t: 'lobby.net', ping: ms, ctype: S.ctype ?? null }); }
  S.lobbyNetTimer = setTimeout(lobbyNet, 20_000);
}
/** Round trip to the lobby server (median of 3), for the hub's quick "too far apart" check before a test link. */
function measureHubRtt() {
  return new Promise(res => {
    const got = [];
    const done = () => { S.onPong = null; got.sort((a, b) => a - b); res(got.length ? got[got.length >> 1] : 0); };
    const timer = setTimeout(done, 1500);
    S.onPong = ms => { got.push(ms); if (got.length === 3) { clearTimeout(timer); done(); } };
    for (let i = 0; i < 3; i++) setTimeout(() => send({ t: 'ping', ts: performance.now() }), i * 120);
  });
}
const LADDER_NAME = { purist: 'Purist Ranked', nhb: 'No Holds Barred Ranked' };
/** Owned DLC fighters from the bridge ({ ids, known }); sent with ranked searches and picks only when known. */
const ownedList = () => (S.owned?.known ? S.owned.ids : undefined);
// ---------- ranked: filters, then your fighter and stage, then Practice, which searches ----------
// Design: docs/design/specs/2026-12-26-ranked-search-in-practice-design.md. S.rp is what was chosen (ranked-practice.js)
// while that Practice is on; the bridge says when the search may run (practice-search: not while its menu is open).
function openFilters(ladder = 'purist') {
  const why = gameProblem(); if (why) { toast(why); return; }
  const d = $('#filters-dialog'); d.dataset.ladder = ladder;
  $('#rf-mode').textContent = LADDER_NAME[ladder]; renderFilters();
  d.showModal(); $('#filters-dialog .filter').focus();
}
$('#rf-cancel').onclick = () => $('#filters-dialog').close();
$('#rf-ok').onclick = () => {
  const d = $('#filters-dialog'), ladder = d.dataset.ladder; d.close();
  if (CONFIG?.launcher) openTraining(ladder); else rankedSearch(ladder);   // without the game there is no Practice to wait in
};
$('#filters-dialog').addEventListener('close', () => { if (S.screen === 'ranked') ladderButton($('#filters-dialog').dataset.ladder)?.focus({ preventScroll: true }); });
const ladderButton = ladder => $(`#screen-ranked [data-ladder="${ladder}"]`);
/** Back on the Ranked menu, on the mode it was opened with. */
function rankedHome(ladder) { openedBy.ranked = ladderButton(ladder); go('ranked'); }
/** Opens Practice with what was chosen; it searches once the fight is on the screen. */
function startRankedPractice(p) {
  S.rp = { ...p, run: false, wait: false };
  S.bridge.send({ t: 'training', search: p.ladder, left: p.left, right: p.right, stage: p.stage, leftColor: p.leftColor, leftWeapon: p.leftWeapon, leftCreation: p.leftCreation });
  showTrainingSplash(rpShown(p));
}
const rpShown = p => ({ left: p.left === 'creation' ? (S.creations?.find(c => c.index === p.leftCreation)?.name ?? nameOf(p.left)) : nameOf(p.left), right: nameOf(p.right), stage: p.stage });
/** After a match: the same again. The game may still be on its way to the main menu, so this waits for it. */
function searchAgainInPractice(p) {
  S.rp = { ...p, run: false, wait: true };
  showTrainingSplash(rpShown(p)); $('#ts-status').textContent = 'Waiting for the game to be ready…';
  clearTimeout(S.rpWait);
  S.rpWait = setTimeout(() => { if (S.rp?.wait) { S.rp = null; rankedHome(p.ladder); toast(gameProblem() ?? 'The game did not get ready. Try again.'); } }, 90_000);
  rpGameReady();
}
function rpGameReady() { if (S.rp?.wait && S.game === 'ready') { clearTimeout(S.rpWait); startRankedPractice(S.rp); } }
/** The bridge: the search may run (the fight is on, no menu open) or must wait. */
function onPracticeSearch(run) {
  if (!S.rp) return;
  S.rp.run = run; clearTimeout(S.rp.timer);
  if (run) rpSearchSoon();
  else if (S.search && !S.match) { if (S.search.lost) { S.search = null; renderSearch(); } else send({ t: 'mm.cancel' }); }
}
/** A short wait: opening and closing the menu quickly must not flood the lobby server. */
function rpSearchSoon(ms = 700) {
  clearTimeout(S.rp.timer);
  S.rp.timer = setTimeout(() => { if (S.rp?.run && !S.search && !S.match) rankedSearch(S.rp.ladder); }, ms);
}
function rpStopped(text) {
  if (!S.rp) return;
  S.rp.run = false; clearTimeout(S.rp.timer);
  S.bridge?.send?.({ t: 'search-state', on: false, stopped: text });
}
function rpRefused(e) {
  const why = stoppedReason(e);
  if (why) { rpStopped(why); toast(why); } else if (S.rp.run) rpSearchSoon(2000);
}
/** A match was found and accepted: the pick made before the search goes in at once, and the VS screen follows. */
async function lockPrepared(m) {
  const p = S.match.prepared = S.rp, id = m.matchId;
  S.rpLast = p; clearTimeout(p.timer);
  showTrainingSplash({ ...rpShown(p), right: m.opponent?.username ?? 'your opponent', stage: null });
  $('#ts-title').textContent = 'Match found'; $('#ts-status').textContent = 'Waiting for your opponent…';
  if (p.left !== 'creation') { S.locked = true; send(lockMessage(id, p, ownedList(), S.ringEdge)); return; }
  await creationPicked({ index: p.leftCreation }, p.wish);
  if (S.match?.id === id && !S.locked) pickByHand();       // it could not be read (creationPicked says so)
}
/** The prepared pick was not taken: choose on the usual screen. */
function pickByHand() { S.match.prepared = null; S.locked = false; S.cursor = 0; go('select'); buildGrid(); }
async function rankedSearch(ladder = 'purist') {
  const why = gameProblem();
  if (why && S.game !== 'training') { toast(why); return; }   // the player may search from an open Practice
  const hubRtt = Math.round(await measureHubRtt());
  if (S.rp && !S.rp.run) return;                      // Practice's menu was opened meanwhile
  send({ t: 'mm.queue', mode: 'ranked', ladder, owned: ownedList(), filters: { ...DEFAULT_FILTERS, ...(S.filters ?? {}) }, ctype: S.ctype ?? null, hubRtt });
}
/** That Practice is over: no search either, and back to the Ranked menu. */
function rpEnded(text) {
  const l = S.rp.ladder; clearTimeout(S.rp.timer); clearTimeout(S.rpWait);
  if (S.search || S.offer) { send({ t: 'mm.cancel' }); S.search = S.offer = null; renderOffer(); }
  S.rp = null; renderSearch(); S.match = null; rankedHome(l); toast(text);
}
function renderOffer() {
  const o = S.offer;
  $('#offer').hidden = !o;
  if (!o) return;
  const p = o.opponent ?? {};
  const nb = Math.max(0, Math.min(4, Math.trunc(Number(o.bars)) || 0)), bars = '▮'.repeat(nb) + '▯'.repeat(4 - nb);
  const ct = { wired: 'Wired', wifi: 'Wi-Fi' };
  $('#offer-text').innerHTML = `${pp?.plateHtml(p) ?? esc(p.username)} · ${rankIcon(p.rank)}${esc(p.rank ?? '')} ${badgeHtml(p.shownBadges)} · ${p.reliability == null ? 'new player' : `reliability ${esc(p.reliability)}%`}<br>`
    + `${esc(o.ping)} ms <span class="bars">${bars}</span> · you ${ct[o.ctypes?.me] ?? '?'}, them ${ct[o.ctypes?.opp] ?? '?'}${o.answered ? ' · waiting for opponent…' : ''}`;
  $('#offer-yes').disabled = $('#offer-no').disabled = !!o.answered;
  pp?.fitPlates($('#offer-text'));
  if (!o.answered && !o.focused) { o.focused = true; setTimeout(() => $('#offer-yes').focus({ preventScroll: true }), 0); }   // A accepts
}
function answerOffer(accept, fromGame = false) {
  const o = S.offer; if (!o || o.answered) return;
  o.answered = true; sfx.stopCountdown();
  send({ t: 'mm.answer', offerId: o.offerId, accept });
  if (!fromGame) S.bridge?.send?.({ t: 'offer-answered', offerId: o.offerId, accept });   // the in-game overlay shows the same answer
  renderOffer();
}
$('#offer-yes').onclick = () => answerOffer(true);
$('#offer-no').onclick = () => answerOffer(false);
const srvRendezvous = () => ({ host: new URL(serverUrl().replace(/^ws/, 'http')).hostname, port: 7461 });
Object.assign(H, {
  pong(m) { S.onPong?.(performance.now() - m.ts); },
  'mm.probe'(m) {
    if (S.bridge?.live) S.bridge.send({ ...m, t: 'probe', me: S.me.id, rendezvous: srvRendezvous() });
    else send({ t: 'mm.probe_result', probeId: m.probeId, failed: true });   // no game / bridge here: can't measure
  },
  'probe.peer'(m) { S.bridge?.send?.({ t: 'probe-peer', peer: m.peer }); },
  'mm.probe_end'() { S.bridge?.send?.({ t: 'probe-end' }); },
  'mm.offer'(m) { S.offer = { ...m }; renderOffer(); S.bridge?.send?.({ ...m, t: 'offer' }); if (m.ms > 0) sfx.countdown(m.ms); },   // tick / tock over its last 5 s
  'mm.offer_end'(m) {
    const answered = S.offer?.offerId === m.offerId && S.offer.answered;
    if (S.offer?.offerId === m.offerId) { S.offer = null; renderOffer(); sfx.stopCountdown(); }
    if (m.result === 'timeout' && answered) toast("Your opponent didn't answer in time. Searching again…");
    S.bridge?.send?.({ t: 'offer-end', offerId: m.offerId });
    if (m.result === 'declined') toast('The match was declined. Searching again…');
    if (m.result === 'gone') toast('Your opponent left. Searching again…');
  },
});

// ---------- character select ----------
// Online (one step, your fighter) and Practice (your fighter, the training dummy, the stage). Art comes from the art
// cache the launcher builds from this PC's own game files (/art/index.json); names are shown where there is none.
const isTraining = () => S.match?.mode === 'training';
const STAGE_STEP = { id: 'stage', title: 'Choose the stage' };
const trainingSteps = () => selectSteps(S.match.ladder ? 'ranked' : 'training');   // ladder: before a ranked search
const stepOf = () => isTraining() ? trainingSteps()[S.match.step] : S.match?.stageStep ? STAGE_STEP : selectSteps('online')[0];
/** Online: the first to lock in chooses the stage (the server's cs.state stagePicker); the grid turns into the stages
 *  while it is your turn, and the step line tells the other player who is choosing and then which stage it is. */
function syncStageStep(m) {
  const turn = stageTurn(m, S.me?.id, S.locked);
  const want = turn === 'choose' && !S.match.stageSent;
  if (want !== !!S.match.stageStep) {
    S.match.stageStep = want; S.cursor = 0; S.stepAt = Date.now();
    if (want) S.cursor = Math.max(0, gridItems().length - 1);   // starts on Random stage
    buildGrid(); markCursor(); renderOnlineStage(); renderHints();
  }
  const stName = code => S.stages?.find(s => s.code === code)?.name ?? code;
  $('#cs-step').textContent = turn === 'choose' && want ? 'Choose the stage' : turn === 'wait' ? 'Your opponent chooses the stage' : turn === 'chosen' ? `Stage: ${stName(m.stage)}` : '';
}
function renderOnlineStage() {
  const on = !!S.match?.stageStep;
  $('#cs-stage').hidden = !on;
  $('#cs-lock').textContent = on ? 'Confirm stage' : S.locked ? 'Change fighter' : 'Confirm fighter';
  $('#cs-hint').textContent = on ? 'WASD to move, Space to choose the stage, Tab to change your fighter.' : 'WASD to move, Space to confirm, Tab to change.';
  if (!on) return;
  renderStagePanel(gridItems()[S.cursor]);
}
/** The stage step's middle: the highlighted stage's preview, its arena shape (in the theme's colour) and its name. */
function renderStagePanel(st) {
  const url = st && st.id !== 'random' ? stageArt(S.art, st.id) : null;
  $('#cs-stage-art').style.backgroundImage = url ? `url(${url})` : '';
  $('#cs-stage-art').classList.toggle('silhouette', !url);
  const shape = st && st.id !== 'random' ? stageShape(S.art, st.id) : null;
  $('#cs-stage-shape').hidden = !shape;
  $('#cs-stage-shape').style.setProperty('--shape', shape ? `url(${shape})` : 'none');
  $('#cs-stage-name').textContent = st?.name ?? '';
}
function chooseStage() {
  const st = gridItems()[S.cursor]; if (!st) return;
  sfx.play('decide');
  S.match.stageSent = true; S.match.stageStep = false;
  send({ t: 'cs.stage', matchId: S.match.id, stage: st.id });
  buildGrid(); markCursor(); renderOnlineStage(); renderHints();
}
function gridItems() {
  if (stepOf().id === 'stage') return [...(S.stages ?? []).map(st => ({ id: st.code, name: st.name, stage: true })), { id: 'random', name: 'Random stage', stage: true }];
  // Character Creation's compass (the player's created fighters) where they are allowed and the game listed some
  const cr = creationsAllowed(S.match) && S.creations?.length ? [{ id: 'creation', name: 'Created fighters' }] : [];
  return [...S.roster, ...cr, { id: 'random', name: 'Random' }];
}
function initials(name) { return /^Random/.test(name) ? '?' : name.replace(/[^A-Za-zØø0-9 ]/g, '').split(' ').map(w => w[0]).join('').slice(0, 2); }

/** Why the player can't pick this fighter here (null = allowed): the mod can't load it yet, Purist bans Inferno,
 *  or a DLC fighter this PC doesn't own. The server checks the same rules. */
function lockReason(c) {
  if (!c || c.id === 'random' || c.id === 'creation' || c.stage) return null;
  if (c.gameId == null) return 'Not playable online yet.';
  if ((S.match?.mode === 'ranked' || S.match?.ladder) && (S.match.ladder ?? 'purist') === 'purist' && c.id === 'inferno') return 'Inferno is not allowed in Purist Ranked.';
  if (c.dlc && S.owned?.known && !S.owned.ids.includes(c.id)) return "You don't own this fighter's DLC.";
  return null;
}
const isLocked = i => !!lockReason(gridItems()[i]);
/** An unowned DLC fighter whose store page is known: locked, but the cursor (keys / pad / mouse) still stops on it so
 *  confirming opens the Buy pop-up (lockedPick). */
const buyable = c => !!(CONFIG?.launcher && c?.dlc && S.owned?.known && !S.owned.ids.includes(c.id) && S.owned.store?.[c.id]);
const isBlocked = i => isLocked(i) && !buyable(gridItems()[i]);
/** Random's question mark and the created-fighters compass: masks (the parchment taken out) drawn in the theme's colour. */
const glyphTile = c => (c.id === 'random' && S.art?.randomGlyph) || (c.id === 'creation' && S.art?.creationGlyph);
function tileHtml(c, i) {
  const lock = lockReason(c);
  const url = c.stage ? stageArt(S.art, c.id) : tileArt(S.art, c.id);
  return `<button class="tile${c.id === 'random' ? ' random' : ''}${c.id === 'creation' ? ' creation' : ''}${c.stage ? ' stage' : ''}${lock ? ' locked' : ''}${lock && buyable(c) ? ' buy' : ''}" role="gridcell" data-i="${i}" data-id="${esc(c.id)}" aria-label="${esc(c.name)}${lock ? ' (locked)' : ''}"${lock ? ` title="${esc(lock)}"` : ''}>
      <span class="ini">${esc(initials(c.name))}</span>
      ${url && glyphTile(c) ? `<span class="glyph" style="--g:url('${esc(url)}')"></span>` : url ? `<img src="${esc(url)}" alt="" data-gone-on-error>` : ''}
      <span class="lbl">${esc(c.name)}</span>
    </button>`;
}
// the player's created fighters (the mod lists them at the game's main menu; the bridge serves /creations.json)
let creationsAt = 0;
function loadCreations() {
  if (!CONFIG?.launcher || Date.now() - creationsAt < 5000) return;
  creationsAt = Date.now();
  fetch('/creations.json', { cache: 'no-store' }).then(r => r.json()).then(list => {
    const next = Array.isArray(list) ? list : [];
    const changed = JSON.stringify(next) !== JSON.stringify(S.creations ?? []);
    S.creations = next;
    if (changed && S.screen === 'select' && S.match && !S.locked && !S.look) { buildGrid(); markCursor(); }
  }).catch(() => {});
}
function buildGrid() {
  loadCreations();
  const items = gridItems();
  if (isLocked(S.cursor) || S.cursor >= items.length) S.cursor = Math.max(0, items.findIndex((_, i) => !isLocked(i)));
  S.gridRows = gridRows(items.length);
  let i = 0;
  $('#cs-grid').innerHTML = S.gridRows.map(n => `<div class="cs-row">${items.slice(i, i += n).map((c, k) => tileHtml(c, i - n + k)).join('')}</div>`).join('');
  $('#cs-grid').setAttribute('aria-label', stepOf().title);
  $('#screen-select').classList.toggle('spectating', !S.match);
  $('#screen-select').classList.toggle('stage-step', stepOf().id === 'stage');
  // both fighters' pictures in Practice (you set up both sides); elsewhere only yours, on the left
  $('#screen-select').classList.toggle('one-side', !['practice', 'training'].includes(S.match?.mode) || !!S.match.ladder);
  if (isTraining()) $('#cs-step').textContent = stepOf().title;
  else if (!S.match) $('#cs-step').textContent = '';
  $('#cs-lock').textContent = isTraining() ? { fighter: 'Confirm fighter', dummy: 'Confirm dummy', stage: S.match.ladder ? 'Search in Practice' : 'Start Training' }[stepOf().id] : S.match?.stageStep ? 'Confirm stage' : S.locked ? 'Change fighter' : 'Confirm fighter';
  $('#cs-hint').textContent = isTraining() ? 'WASD to move, Space to confirm, Tab to go back.' : 'WASD to move, Space to confirm, Tab to change.';
  renderArtNote();
  if (S.look) renderLook();                  // rebuilt while choosing a colour / weapon (art or DLC list arrived)
}
function renderArtNote() { $('#cs-art-note').hidden = !(CONFIG?.launcher && S.artState === 'preparing'); }

$('#cs-grid').onclick = e => {
  const t = e.target.closest('.tile'); if (!t || !S.match) return;
  if ((S.locked && !S.match.stageStep) || Date.now() - (S.stepAt ?? 0) < 300) return;      // the Enter that confirmed a step also clicks the focused tile
  if (S.match.stageStep) { S.cursor = Number(t.dataset.i); hover(); if (e.detail >= 2) chooseStage(); return; }
  if (isLocked(Number(t.dataset.i))) { if (!isBlocked(Number(t.dataset.i))) { S.cursor = Number(t.dataset.i); hover(); } lockedPick(gridItems()[Number(t.dataset.i)]); return; }
  S.cursor = Number(t.dataset.i); hover();
  if (e.detail >= 2) lock();
};
$('#cs-grid').onmouseover = e => {
  const t = e.target.closest('.tile'); if (!t || !S.match || S.locked || isBlocked(Number(t.dataset.i))) return;
  if (Number(t.dataset.i) !== S.cursor) { S.cursor = Number(t.dataset.i); hover(); }
};
$('#cs-lock').onclick = () => S.look ? lookNext() : S.match?.stageStep ? chooseStage() : S.locked ? unlock() : lock();
function hover() {
  if (S.match.mode === 'practice') { renderPracticeSelect(); markCursor(); return; }
  if (isTraining()) { renderTrainingSelect(); markCursor(); return; }
  if (S.match.stageStep) { renderOnlineStage(); markCursor(); return; }
  send({ t: 'cs.hover', matchId: S.match.id, charId: gridItems()[S.cursor].id }); markCursor();
}
function lock() {
  sfx.play('decide');
  if (isLocked(S.cursor)) { lockedPick(gridItems()[S.cursor]); return; }
  const item = gridItems()[S.cursor];
  if (item.id === 'creation') return openCreations(creationPicked);   // the compass: choose one of your creations
  // a fighter (not Random, not a stage): its colour and weapon next (openLook), then the step it confirms
  const then = fn => item.stage ? fn({}) : openLook(item.id, fn);
  if (S.match.mode === 'practice') return then(look => startPractice(item.id, look));
  if (isTraining()) return then(look => trainingNext(look));
  then(look => { S.locked = true; send({ t: 'cs.lock', matchId: S.match.id, charId: item.id, owned: ownedList(), stages: true, ruins: S.ringEdge, ...look }); $('#cs-lock').textContent = 'Change fighter'; renderHints(); });
}

// ---------- colour and weapon: A through Color -> Weapon -> Confirm, B steps back (Back at Color: the grid again) ----------
function openLook(charId, done) {
  const n = looksOf(charId);
  if (!n.colors && !n.weapons) return done({});
  S.look = { charId, step: 0, color: 0, weapon: 0, done };
  // every picture of this fighter is loaded now, so moving along the row never shows an empty frame
  lookPics = [...Array.from({ length: n.colors }, (_, i) => colorPic(charId, i)), ...Array.from({ length: n.weapons }, (_, i) => weaponPic(charId, i))]
    .map(src => Object.assign(new Image(), { src }));
  S.stepAt = Date.now();
  renderLook();
}
let lookPics = [];
/** The chosen colour (and, from the weapon step on, the weapon) shown above the menu; no picture = the usual art stays. */
function renderLookPics(L) {
  const box = $('#cs-preview'), body = $('#cs-preview-body'), weapon = $('#cs-preview-weapon');
  const pic = (img, src) => { if (img.getAttribute('src') !== src) img.src = src; };
  if (!L) { box.hidden = true; $('#screen-select').classList.remove('has-preview'); return; }
  body.onload = () => { if (S.look) { box.hidden = false; $('#screen-select').classList.add('has-preview'); } };
  body.onerror = () => { box.hidden = true; $('#screen-select').classList.remove('has-preview'); };
  weapon.onload = () => { weapon.parentElement.classList.remove('is-missing'); };
  weapon.onerror = () => { weapon.parentElement.classList.add('is-missing'); };
  pic(body, colorPic(L.charId, L.color)); pic(weapon, weaponPic(L.charId, L.weapon));
  if (body.complete && body.naturalWidth) body.onload();
  body.alt = `${nameOf(L.charId)}, color ${L.color + 1}`; weapon.alt = `Weapon ${L.weapon + 1}`;
  box.classList.toggle('with-weapon', L.step > 0);
}
function renderLook() {
  const L = S.look;
  renderLookPics(L);
  $('#screen-select').classList.toggle('looking', !!L);
  $('#cs-look').hidden = $('#cs-back').hidden = !L;
  if (!L) return;
  const n = looksOf(L.charId);
  const opts = (k, count) => Array.from({ length: count }, (_, i) =>
    `<button class="look-opt${i === L[k] ? ' is-on' : ''}" role="radio" aria-checked="${i === L[k]}" data-look="${k}" data-v="${i}" aria-label="${k === 'color' ? 'Color' : 'Weapon'} ${i + 1}">${i + 1}</button>`).join('');
  $('#cs-look-colors').innerHTML = opts('color', n.colors);
  $('#cs-look-weapons').innerHTML = opts('weapon', n.weapons);
  $$('.cs-look-row').forEach(row => { const r = Number(row.dataset.row); row.classList.toggle('is-active', r === L.step); row.classList.toggle('is-done', r < L.step); });
  $('#cs-look-title').textContent = L.step < 2 ? nameOf(L.charId) : `${nameOf(L.charId)} · Color ${L.color + 1} · Weapon ${L.weapon + 1}`;
  $('#cs-lock').textContent = ['Select color', 'Select weapon', 'Confirm'][L.step];
  $('#cs-hint').textContent = L.step < 2 ? 'A / D to choose, Space to select, Tab to go back.' : 'Space to confirm, Tab to go back.';
  const focus = L.step < 2 ? $(`.look-opt[data-look="${L.step ? 'weapon' : 'color'}"][data-v="${L.step ? L.weapon : L.color}"]`) : $('#cs-lock');
  focus?.focus({ preventScroll: true });
  renderHints();
}
function lookNext() {
  const L = S.look; if (!L) return;
  sfx.play('decide');
  if (L.step < 2) { L.step++; S.stepAt = Date.now(); renderLook(); return; }
  S.look = null; renderLook(); buildGrid(); markCursor();
  L.done({ color: L.color, weapon: L.weapon });
}
function lookBack() {
  const L = S.look; if (!L) return;
  sfx.play('cancel');
  if (L.step > 0) { L.step--; renderLook(); return; }
  S.look = null; renderLook(); buildGrid(); markCursor();
  if (isTraining()) renderTrainingSelect(); else if (S.match?.mode === 'practice') renderPracticeSelect();
}
function lookMove(d) {
  const L = S.look; if (!L || L.step > 1) return;
  const k = L.step ? 'weapon' : 'color', n = looksOf(L.charId)[k === 'color' ? 'colors' : 'weapons'];
  L[k] = (L[k] + d + n) % n; renderLook();
}
$('#cs-look').addEventListener('click', e => {
  const b = e.target.closest('.look-opt'); const L = S.look; if (!b || !L || Date.now() - (S.stepAt ?? 0) < 300) return;
  L[b.dataset.look] = Number(b.dataset.v);
  L.step = b.dataset.look === 'color' ? 1 : 2;     // a click picks and moves on (Color -> Weapon -> Confirm)
  S.stepAt = Date.now(); renderLook();
});
$('#cs-back').onclick = () => lookBack();
/** A locked fighter was picked: an unowned DLC fighter opens the Buy pop-up (its store page in the Steam client);
 *  any other lock says why. */
function lockedPick(c) {
  const appid = c?.dlc && S.owned?.known && !S.owned.ids.includes(c.id) ? S.owned.store?.[c.id] : null;
  if (!appid || !CONFIG?.launcher) { toast(lockReason(c)); return; }
  const d = $('#dlc-dialog'); d.dataset.id = c.id;
  $('#dlc-title').textContent = `${c.name} is DLC`;
  $('#dlc-text').textContent = `You don't own ${c.name} yet. Open the DLC's store page in Steam? After buying it, restart Conventus to play this fighter.`;
  d.showModal(); $('#dlc-buy').focus();
}
$('#dlc-no').onclick = () => $('#dlc-dialog').close();
$('#dlc-buy').onclick = () => {
  const d = $('#dlc-dialog'); d.close();
  S.bridge.send({ t: 'store', id: d.dataset.id });
  toast('Opening the store page in Steam…');
};
$('#dlc-dialog').addEventListener('close', () => { if (S.screen === 'select' && S.match) markCursor(); });
// ---------- created fighters: the compass opens a window of the player's creations (their in-game pictures) ----------
function openCreations(done) {
  const tiles = creationTiles(S.creations, S.roster, S.owned);
  if (!tiles.length) { toast('No created fighters yet. Make one in Character Creation, then return to the main menu.'); return; }
  $('#cc-grid').innerHTML = tiles.map((t, i) => `<button class="tile cc-tile${t.lock ? ' locked' : ''}${t.lock && buyable(S.roster.find(r => r.id === t.charId)) ? ' buy' : ''}" data-ci="${i}" aria-label="${esc(t.name)}, ${esc(t.sub)}${t.lock ? ' (locked)' : ''}"${t.lock ? ` title="${esc(t.lock)}"` : ''}>
      <span class="ini">${esc(initials(t.name))}</span>${t.art ? `<img src="${esc(t.art)}" alt="" data-gone-on-error>` : ''}
      <span class="lbl">${esc(t.name)}<small>${esc(t.sub)}</small></span></button>`).join('');
  S.ccPick = { tiles, done };
  S.stepAt = Date.now();
  $('#cc-dialog').showModal();
  $('#cc-grid .cc-tile')?.focus();
}
$('#cc-grid').onclick = e => {
  const b = e.target.closest('.cc-tile'); const p = S.ccPick;
  if (!b || !p || Date.now() - (S.stepAt ?? 0) < 300) return;   // the Enter that opened the window also clicks the first tile
  const t = p.tiles[Number(b.dataset.ci)];
  $('#cc-dialog').close();
  if (t.lock) { lockedPick(S.roster.find(r => r.id === t.charId)); return; }   // an unowned DLC base: the Buy pop-up
  sfx.play('decide'); p.done(t);
};
$('#cc-cancel').onclick = () => $('#cc-dialog').close();
$('#cc-dialog').addEventListener('close', () => { S.ccPick = null; if (S.screen === 'select' && S.match) markCursor(); });
async function creationPicked(t, stage) {   // stage: chosen before a ranked search
  if (isTraining()) return trainingNext({}, t.index);
  let c = null;
  try { const r = await fetch(`/creations/${t.index}.json`, { cache: 'no-store' }); if (r.ok) c = await r.json(); } catch {}
  if (!c) { toast("That created fighter could not be read. Return to the game's main menu once, then try again."); return; }
  if (!S.match || S.locked) return;
  S.myCreation = { index: t.index };
  S.locked = true;
  if (c.thumb) send({ t: 'cs.thumb', matchId: S.match.id, png: c.thumb });   // the opponent's screen shows its picture
  send({ ...creationLock(S.match.id, c, ownedList()), stages: true, ruins: S.ringEdge, ...(stage ? { stage } : {}) });
  $('#cs-lock').textContent = 'Change fighter'; renderHints();
}
function unlock() {
  S.locked = false; send({ t: 'cs.unlock', matchId: S.match.id }); $('#cs-lock').textContent = 'Confirm fighter';
  if (S.match.stageStep) { S.match.stageStep = false; buildGrid(); markCursor(); renderOnlineStage(); renderHints(); }
}
function markCursor() { $$('.tile').forEach((t, i) => t.classList.toggle('mine', i === S.cursor)); if (!S.look) $$('.tile')[S.cursor]?.focus({ preventScroll: true }); }

document.addEventListener('keydown', e => {
  if (S.screen !== 'select' || !S.match || $('dialog[open]')) return;   // a pop-up (Buy DLC) takes the keys / pad
  if (S.look) {                                                           // choosing colour / weapon
    const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (d) { e.preventDefault(); lookMove(d); }
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') e.preventDefault();
    else if (e.key === 'Enter') { e.preventDefault(); if (!e.repeat) lookNext(); }
    else if (e.key === 'Escape') { e.preventDefault(); lookBack(); }
    return;
  }
  const dir = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' }[e.key];
  if (dir && (!S.locked || S.match.stageStep)) { e.preventDefault(); S.cursor = moveCursor(S.cursor, dir, S.gridRows ?? [], isBlocked); hover(); }
  else if (e.key === 'Enter' && S.match.stageStep) { e.preventDefault(); if (!e.repeat && Date.now() - (S.stepAt ?? 0) > 300) chooseStage(); }
  else if (e.key === 'Enter') { e.preventDefault(); if (!e.repeat && !S.locked) lock(); }   // a held Enter must not run through the Practice steps
  else if (e.key === 'Escape' && isTraining()) { e.preventDefault(); trainingBack(); }
  else if (e.key === 'Escape' && S.match.mode === 'practice') { e.preventDefault(); S.match = null; go('casual'); }
  else if (e.key === 'Escape' && S.locked) { e.preventDefault(); unlock(); }
});

function nameOf(id) { if (!id) return ''; if (id === 'random') return 'Random'; if (id === 'creation') return 'Created fighters'; return S.roster.find(r => r.id === id)?.name ?? id; }

/** One side's big art: the fighter's full-body art, or a silhouette (Random, nobody yet, the opponent still choosing). */
function renderSideArt(el, charId, artUrl) {   // artUrl: a created fighter's own picture
  const key = (charId ?? '') + (artUrl ?? '');
  if (el.dataset.char === key && el.dataset.art === String(!!S.art)) return;
  el.dataset.char = key; el.dataset.art = String(!!S.art);
  const url = artUrl ?? (charId && charId !== 'random' ? sideArt(S.art, charId) : null);
  const silhouette = !charId || charId === 'random';
  el.classList.toggle('silhouette', silhouette);
  el.style.backgroundImage = url ? `url(${url})` : silhouette && S.art?.random ? `url(/art/${S.art.random})` : '';
  el.innerHTML = silhouette ? '' : url ? '' : `<span class="mono">${esc(initials(nameOf(charId)))}</span>`;
  if (el.classList.contains('vs-art')) centreArt(el, url);   // the VS screens: the fighter in the middle of the frame
}

function renderSelect(m) {
  S.lastSelect = m;
  $('#cs-mode').textContent = (m.mode === 'ranked' && S.match?.ladder ? LADDER_NAME[S.match.ladder] : MODE_NAME[m.mode]) + (m.spectating ? ' · spectating' : '');
  const tEl = $('#cs-timer'); tEl.textContent = m.phase === 'select' ? m.secondsLeft : ''; tEl.classList.toggle('low', m.secondsLeft <= 10);
  $$('.tile').forEach(t => t.classList.remove('c1', 'c2', 'l1', 'l2'));
  for (const p of m.players) {
    const slot = panelSlot(p, S.me?.id, m.spectating), k = 'p' + slot;   // you on the left whichever game side you are
    // your own side follows your cursor; the opponent's shows only once they confirm (spectators see both cursors)
    const charId = p.local || m.spectating || p.id === S.me?.id ? (p.pick ?? p.hover) : p.pick;
    $(`#cs-${k}-who`).innerHTML = `${avatarHtml(p, 'md')}<b>${esc(p.username)}</b>${p.tier ? ` · ${esc(p.tier)} ${esc(p.rating ?? '')}` : ''}${p.id === S.me?.id ? ' · you' : ''}`;
    // a created fighter: its name and base fighter, its picture (yours from the art cache, the opponent's relayed)
    const own = p.local || p.id === S.me?.id;
    const cp = charId === 'creation' ? creationPanel(p, S.roster, own ? { index: p.ownIndex ?? S.myCreation?.index } : null) : null;
    $(`#cs-${k}-name`).textContent = cp ? `${cp.name} · ${cp.sub}` : nameOf(charId);
    const st = $(`#cs-${k}-state`); st.textContent = p.pick ? 'Ready' : p.waiting ?? 'Choosing…'; st.classList.toggle('locked', !!p.pick);
    renderSideArt($(`#cs-${k}-art`), charId, cp?.art ?? undefined);
    if (stepOf().id === 'stage') continue;
    const idx = gridItems().findIndex(c => c.id === (p.pick ?? p.hover));
    const tile = $$('.tile')[idx];
    if (tile && (p.local || p.id === S.me?.id || p.pick || m.spectating)) tile.classList.add('c' + slot, ...(p.pick ? ['l' + slot] : []));
  }
}

// ---------- Practice: the game's Training mode, set up here (fighter, dummy, stage), then straight into the battle ----------
async function openTraining(ladder) {   // ladder: before a ranked search (openFilters); the buttons pass their click
  if (!CONFIG?.launcher) { toast('Practice needs the launcher with the game (npm run launcher).'); return; }
  const why = gameProblem(); if (why) { toast(why); return; }
  if (S.game !== 'ready') { toast('SOULCALIBUR VI is still starting. Try again in a moment.'); return; }
  if (!S.roster.length) { toast('Waiting for the fighter list from the server…'); return; }
  S.match = { id: 'training', mode: 'training', side: 1, step: 0, picks: {}, ...(typeof ladder === 'string' ? { ladder } : {}) };
  S.locked = false; S.start = null; S.cursor = 0;
  go('select'); buildGrid(); renderTrainingSelect(); markCursor();
  try { S.stages = await (await fetch('/stages.json', { cache: 'no-store' })).json(); } catch { S.stages = []; }
}
function renderTrainingSelect() {
  const me = S.me ?? { id: 'you', username: 'You', tier: '', rating: '' };
  const { step, picks, ladder } = S.match, cur = gridItems()[S.cursor]?.id;
  // a created fighter already chosen for a side (its name, base style and own picture)
  const crOf = k => { const i = S.match.creations?.[k], c = S.creations?.find(x => x.index === i); return c ? { creation: { name: c.name, style: c.style }, ownIndex: i } : {}; };
  const dummyStep = step === 1 && !ladder;
  renderSelect({ mode: ladder ? 'ranked' : 'training', phase: 'training', players: [
    { side: 1, local: true, id: me.id, username: me.username, tier: me.tier, rating: me.rating, hover: step === 0 ? cur : picks.fighter, pick: step > 0 ? picks.fighter : null, ...(step > 0 ? crOf('fighter') : {}) },
    { side: 2, local: true, id: 'dummy', username: 'Training dummy', hover: dummyStep ? cur : picks.dummy, pick: step > 1 ? picks.dummy : null, waiting: step < 1 ? 'Next' : 'Choosing…', ...(step > 1 ? crOf('dummy') : {}) }].slice(0, ladder ? 1 : 2) });
  const stageStep = stepOf().id === 'stage';
  $('#cs-stage').hidden = !stageStep;
  if (stageStep) renderStagePanel(gridItems()[S.cursor]);
}
function trainingNext(look = {}, crIndex) {   // crIndex: the created fighter picked in the compass window
  const { step } = S.match, item = gridItems()[S.cursor];
  if (!item) return;
  S.match.picks[trainingSteps()[step].id] = item.id;
  (S.match.creations ??= {})[trainingSteps()[step].id] = item.id === 'creation' ? crIndex : undefined;
  (S.match.looks ??= {})[trainingSteps()[step].id] = look;
  if (step < trainingSteps().length - 1) { S.match.step++; S.cursor = 0; S.stepAt = Date.now(); buildGrid(); renderTrainingSelect(); markCursor(); return; }
  const real = S.roster.filter(c => !lockReason(c) && Number.isInteger(c.gameId));
  const anyone = () => real[Math.floor(Math.random() * real.length)].id;
  const { fighter, dummy, stage } = S.match.picks;
  const stages = S.stages ?? [];
  if (S.match.ladder) {
    const last = localStorage.getItem('sc6.dummy'), p = prepared(S.match.ladder, S.match, { dummy: real.some(c => c.id === last) ? last : null, anyone, stages });
    S.match = null; startRankedPractice(p); return;
  }
  if (dummy !== 'creation') localStorage.setItem('sc6.dummy', dummy);
  const lk = S.match.looks ?? {};
  const msg = { t: 'training', left: fighter === 'random' ? anyone() : fighter, right: dummy === 'random' ? anyone() : dummy,
    leftColor: lk.fighter?.color, leftWeapon: lk.fighter?.weapon, rightColor: lk.dummy?.color, rightWeapon: lk.dummy?.weapon,
    leftCreation: S.match.creations?.fighter, rightCreation: S.match.creations?.dummy,
    stage: stage === 'random' && stages.length ? stages[Math.floor(Math.random() * stages.length)].code : stage };
  const who = (id, k) => id === 'creation' ? (S.creations?.find(c => c.index === S.match.creations?.[k])?.name ?? nameOf(id)) : nameOf(id);
  const shown = { left: who(msg.left, 'fighter'), right: who(msg.right, 'dummy'), stage: msg.stage };
  S.match = null;
  S.bridge.send(msg);
  showTrainingSplash(shown);
}
// While the game loads Training (hidden, about 10-20 s), the launcher shows a splash instead of going back to its menu.
// The game comes forward over it once the fight is on; back on the game's main menu, the launcher returns to Casual.
function showTrainingSplash({ left, right, stage }) {
  $('#ts-title').textContent = 'Practice';
  $('#ts-fighters').textContent = `${left} vs ${right}`;
  const st = (S.stages ?? []).find(x => x.code === stage);
  $('#ts-stage-name').textContent = st?.name ?? '';
  const url = stage && stage !== 'random' ? stageArt(S.art, stage) : null;
  $('#ts-stage').style.backgroundImage = url ? `url(${url})` : '';
  $('#ts-status').textContent = 'Opening Training mode in the game…';
  go('training');
}
const showPracticeOn = () => { $('#ts-status').textContent = "Practice is on in the game. Its menu (Start on the pad, Tab on the keyboard) brings you back here."; };
function trainingBack() {
  if (S.match.step === 0) { const l = S.match.ladder; S.match = null; if (l) rankedHome(l); else go('casual'); return; }
  S.match.step--; S.stepAt = Date.now(); S.cursor = Math.max(0, gridItems().findIndex(c => c.id === S.match.picks[trainingSteps()[S.match.step].id]));
  buildGrid(); renderTrainingSelect(); markCursor();
}

// ---------- the art cache (launcher) ----------
// ---------- menu music: the game's own main menu track, decoded by the bridge from the player's game files ----------
const musicPrefs = () => ({ on: localStorage.getItem('sc6.musicOn') !== '0', volume: Math.min(100, Math.max(0, Number(localStorage.getItem('sc6.musicVolume') ?? 60))) });
const music = createMusic(musicPrefs());
const goodbye = createGoodbye({ music, say: () => sfx.speak([S.voice?.bye], { delay: 0.3 }) });   // the closing screen
async function onMusic(m) {
  S.musicState = m.state; S.musicText = m.text ?? null;
  if (m.state === 'ready') { try { const man = await (await fetch('/music/index.json', { cache: 'no-store' })).json(); S.musicCue = man.cue; S.voice = man.voice; music.setReady(man); sfx.load(man); sayTitle(); } catch {} }
  if (S.screen === 'options') renderMusicOptions();
}
function renderMusicOptions() {
  const p = musicPrefs();
  $('#opt-music-on').checked = p.on; $('#opt-music-vol').value = p.volume; $('#opt-music-vol-out').textContent = p.volume + '%';
  $('#opt-music-vol').disabled = !p.on;
  const q = sfxPrefs();
  $('#opt-chat-filter').checked = chatFilterOn();
  $('#opt-steam-picture').checked = steamPictureOn();
  $('#opt-sfx-on').checked = q.on; $('#opt-sfx-vol').value = q.volume; $('#opt-sfx-vol-out').textContent = q.volume + '%'; $('#opt-sfx-vol').disabled = !q.on;
  $('#opt-music-status').textContent = S.musicState === 'failed' ? `The menu music couldn't be read from your game files (${S.musicText ?? 'unknown error'}).`
    : S.musicState === 'preparing' ? 'Preparing the menu music from your game files…'
    : S.musicState === 'ready' ? `${/SoulCalibur2/.test(S.musicCue) ? 'A SoulCalibur 2 track' : /SoulEdge/.test(S.musicCue) ? 'A Soul Edge track' : 'The main menu theme'} from your own copy of the game. It fades out while the game is on screen.` : 'Menu music plays when the launcher runs the game.';
}
for (const ev of ['keydown', 'pointerdown']) addEventListener(ev, () => music.unlock(), { capture: true });

// ---------- interface sounds: the game's own menu sound effects (synthesized where the game files don't give one) ----------
const sfxPrefs = () => ({ on: localStorage.getItem('sc6.sfxOn') !== '0', volume: Math.min(100, Math.max(0, Number(localStorage.getItem('sc6.sfxVolume') ?? 60))) });
const sfx = createSfx(sfxPrefs());
const burn = createBurn(), vsClouds = createVsClouds($('#screen-match'));   // match found / VS screen
// the picture gallery (gallery.js): health bars and themes are chosen in it
const gallery = createGallery();
// launcher themes (look.js): the theme picker, installer and editor in Options > Launcher; a theme's own music and sounds
const look = createLook({ me: () => S.me?.username ?? null, onAudio: ({ music: m, sounds }) => { music.setOverride(m); sfx.setOverrides(sounds); }, toast: t => toast(t), sfx, gallery, onMore: () => downloads.open('theme', $('#opt-theme')) });
look.start();
// health bar packs (healthbars.js): Options > Advanced > Health bars, launcher only
const healthBars = createHealthBars({ toast: t => toast(t), gallery, onMore: () => downloads.open('bars', $('#bars-open')) });
// extra ground textures, themes and health bars from the release page (downloads.js), launcher only
const downloads = createDownloads({ toast: t => toast(t), onInstalled: type => { if (type === 'theme') look.refresh(); else if (type === 'bars') healthBars.render(); } });
sfx.load(null);                                   // synthesized until the bridge has the game's sounds
// the on-screen keyboard (osk.js): A on a text field opens it
const osk = createOsk({ onSound: k => sfx.play(k) });
// focus moves (keys, Tab, d-pad, mouse hover) -> move; clicks / Enter / A -> decide (back buttons: cancel); tabs -> tab.
// lastSfxEl: the element the last move sound was for, so a hover and the focus it causes (or a pad press under a
// resting mouse) sound once.
let lastKeyAt = -1e9, lastInputAt = -1e9, lastSfxEl = null;
addEventListener('keydown', () => { lastKeyAt = lastInputAt = performance.now(); }, { capture: true });
addEventListener('pointerdown', () => { lastInputAt = performance.now(); }, { capture: true });
const SFX_FOCUSABLE = 'button, input, select, summary, a[href], .tile';
document.addEventListener('focusin', e => {
  const el = e.target, fresh = el !== lastSfxEl; lastSfxEl = el;
  if (fresh && performance.now() - lastInputAt < 400) sfx.play('move');      // focus moved by the player, not by a screen opening
});
document.addEventListener('pointerover', e => {
  if (e.pointerType && e.pointerType !== 'mouse') return;
  const el = e.target.closest?.(SFX_FOCUSABLE);
  if (!el || el === lastSfxEl || el.disabled || performance.now() - lastKeyAt < 250) return;   // layout moved under a still mouse
  lastSfxEl = el; sfx.play('move');
});
/** The mouse steers: the focus follows it, so only one control is ever lit up (input-mode.js). Typing keeps its field. */
function followMouse(t) {
  if (document.body.classList.contains('pad-nav') || isTextField(document.activeElement)) return;
  const el = pointedControl(t);
  if (el && el !== document.activeElement && !isTextField(el)) el.focus({ preventScroll: true });
}
document.addEventListener('pointerover', e => { if (e.pointerType === 'mouse' && !e.buttons) followMouse(e.target); });
// a screen that opens under the mouse puts the focus on its first option: back to what the mouse is on
document.addEventListener('focusin', () => { if (!document.body.classList.contains('pad-nav')) requestAnimationFrame(() => followMouse([...document.querySelectorAll(':hover')].pop())); });
addEventListener('keydown', e => { if (keySteers(e, isTextField(document.activeElement))) { S.keysLast = true; setPadNav(true, false); } }, { capture: true });
// the keyboard's keys (input-mode.js) go on as the controller's presses. On the document: the window's own listeners (push to talk,
// the on-screen keyboard) come first
document.addEventListener('keydown', e => {
  if (e.defaultPrevented || (OPEN_LIST && $(OPEN_LIST))) return;                  // an open dropdown list has its own keys
  const el = document.activeElement, key = launcherKey(e, isTextField(el)); if (!key) return;
  if (e.key === 'Tab' && el?.closest('#watch')) return;                           // the spectator column: Tab switches to fullscreen (watch.js)
  e.preventDefault(); e.stopImmediatePropagation();
  if (key === 'none' || (e.repeat && key === 'Escape')) return;                     // held down, Tab goes back one step, not all the way
  const went = (el ?? document).dispatchEvent(new KeyboardEvent('keydown', { key, repeat: e.repeat, bubbles: true, cancelable: true }));
  if (went && key === 'Enter' && !e.repeat && el?.matches('button, summary, a[href]')) el.click();   // a made-up Enter presses nothing by itself
}, { capture: true });
document.addEventListener('click', e => {
  const el = e.target.closest?.('button, summary, a[href], input[type=checkbox]');
  if (!el || el.disabled) return;
  sfx.play(el.classList.contains('tab') ? 'tab' : el.matches('.back, #offer-no, #exit-no, [data-sfx=cancel]') ? 'cancel' : 'decide');
}, true);

async function onArt(m) {
  const was = S.artState; S.artState = m.state;
  if (m.state === 'ready') { try { S.art = await (await fetch('/art/index.json', { cache: 'no-store' })).json(); } catch { S.art = null; } }
  if (m.state === 'failed' && was !== 'failed') toast("Couldn't read the fighter art from your game, so names are shown instead.");
  if (S.screen === 'select' && S.match) {
    buildGrid();
    if (isTraining()) renderTrainingSelect(); else if (S.match.mode === 'practice') renderPracticeSelect(); else if (S.lastSelect) renderSelect(S.lastSelect);
    markCursor();
  }
  else renderArtNote();
}

// ---------- versus / match ----------
const MODE_NAME = { training: 'Practice', ranked: 'Ranked match', casual: 'Casual match', lobby: 'Lobby match', tournament: 'Tournament match', practice: 'Practice vs test opponent' };
/** The fight's stage behind the VS (none for Random or a stage without art). */
function renderVsStage(el, stage) {
  const url = stage && stage !== 'random' ? stageArt(S.art, stage) : null;
  el.style.backgroundImage = url ? `url(${url})` : '';
  el.hidden = !url;
}
/** A fighter's picture on a VS screen: the portrait, or a created fighter's own picture (its base fighter's when there is none). */
function renderVsArt(el, p) {
  const name = el.closest('.vs-side').querySelector('.vs-char'); name.style.setProperty('--ems', nameEms(name.textContent).toFixed(2));
  const cr = p.char === 'creation' ? creationVs(p, S.roster, p.id === S.me?.id, S.creations, S.myCreation?.index) : null;
  el.classList.toggle('creation', !!cr?.art);
  renderSideArt(el, cr ? cr.base : p.char, cr?.art ?? undefined);
}
/** The VS screen. clouds: they part and show it, before a match only; a new stage or fighter between fights gets the plain zoom-out. */
function renderVersus({ clouds = false } = {}) {
  const st = S.start;
  if (!st) return;
  $('#vs-mode').textContent = MODE_NAME[st.mode] ?? '';
  renderVsStage($('#vs-stage'), st.stage);
  for (const p of st.players) {
    $(`#vs-p${p.side}-char`).textContent = p.char === 'creation' && p.creation?.name ? p.creation.name : nameOf(p.char);
    $(`#vs-p${p.side}`).textContent = p.tier ? `${p.username} · ${p.tier}` : p.username;
    renderVsArt($(`#vs-p${p.side}-art`), p);
  }
  // the clouds part, the fighters come forward, then the VS (style.css .vs-clouded.vs-in + vs-clouds.js)
  const scr = $('#screen-match'); scr.classList.remove('vs-in'); scr.classList.toggle('vs-clouded', clouds); void scr.offsetWidth; scr.classList.add('vs-in');
  if (clouds) vsClouds.play({ onPart: () => sfx.play('wind', { force: true }) });
}
/** The after-battle overlay's options from the server's match.result: can the pair play on, the lobby set's score,
 *  and what Leave does (a lobby has no queue: the pair may always play on). */
function pbOptions(m) {
  const start = S.start, lobby = start?.mode === 'lobby';
  const opp = start?.players.find(p => p.id !== S.me.id)?.id;
  const ft = m.set?.firstTo ?? 1, wins = m.set?.wins ?? {};
  const decided = Object.values(wins).some(n => n >= ft);
  const o = { canRematch: m.canRematch !== false, set: lobby && ft > 1 ? { me: wins[S.me.id] ?? 0, opp: wins[opp] ?? 0, ft } : null,
    leaveHint: !lobby ? 'Back to search' : ft > 1 && !decided ? 'Forfeit the set' : 'Back to the lobby', note: '' };
  return o;
}
function setStatus(html, raw = false) { $('#match-status')[raw ? 'innerHTML' : 'textContent'] = html; }

// The rematch series is over: back to the mode screen the player started from (Casual / Ranked), for both players.
function endSeries(who, reason) {
  const mode = S.start?.mode ?? S.match?.mode;
  if (S.series && S.start && S.series.done === S.start.matchId) send({ t: 'match.rematch_cancel', matchId: S.start.matchId });
  // the game could not restart the battle in place: the new match is void (cancel on the match it came from)
  else if (reason === 'restart' && S.series?.prev) send({ t: 'match.rematch_cancel', matchId: S.series.prev });
  else if (S.series && S.start && S.series.menu === S.start.matchId) S.leftSeries = S.start.matchId;   // its result: a toast
  S.series = null; S.match = null; S.start = null;
  const up = !!S.rankUp;
  goMode(mode);                                     // a rank-up waiting: its screen (goMode) instead of a note
  if (up) return;
  const back = modeBackText(mode, !!S.lobby);
  if (reason === 'timeout') toast(`Time ran out. ${back}`);
  else if (reason === 'refused' || reason === 'unconfirmed') toast(`The server could not start that rematch. ${back}`);
  else if (reason === 'game') toast(`SOULCALIBUR VI closed after the fight. ${back}`);
  else if (reason === 'restart') toast(`SOULCALIBUR VI could not restart the fight. ${back}`);
  else if (reason === 'link') toast(`The connection to your opponent was lost. ${back}`);
  else toast(who === 'opponent' ? `Your opponent returned to search. ${back}` : back);
}
function leaveMatch() {
  const mode = S.match?.mode ?? S.start?.mode;
  S.bridge?.send?.({ t: 'end' });
  S.match = null; S.start = null;
  goMode(mode);
}
/** The match is over without anything to choose (opponent gone): back to the mode's menu with a note. */
function toModeMenu(why) {
  const mode = S.start?.mode ?? S.match?.mode;
  S.series = null; S.match = null; S.start = null;
  const up = !!S.rankUp;
  goMode(mode);
  if (!up) toast(`${why} ${modeBackText(mode, !!S.lobby)}`);
}
/** Back to the menu of the mode the match was played in (a lobby match: its room, if still in it). */
function goMode(mode) {
  go(modeScreen(mode, !!S.lobby));
  if (S.screen === 'lobby') renderLobby();
  if (S.rankUp && !S.match) rankUpNow();           // a promotion that waited for the match to be left
}
/** A promotion in ranked play (S.rankUp, from match.result): out of matchmaking (a running search or match offer is
 *  cancelled, the finished match left for the Ranked menu, no Search again), then the rank-up screen over the Ranked
 *  menu. A new match that is already under way goes on: the screen comes when it is left (goMode). */
function rankUpNow() {
  const up = S.rankUp;
  if (!up || (S.match && S.start?.matchId !== up.matchId)) return;
  S.rankUp = null; clearTimeout(S.rankUpWait);
  if (S.search || S.offer) { cancelSearch(); S.offer = null; renderOffer(); }
  if (S.match || S.start) { S.series = null; S.match = null; S.start = null; S.matchDone = false; goMode('ranked'); }
  uiLog(`ranked up to ${up.name}: out of matchmaking, rank-up screen`);
  rankUp.show(up);
}
function renderMatchActions(phase) {
  const box = $('#match-actions');
  S.matchDone = phase === 'done';
  if (phase === 'done') {
    const again = { lobby: 'Back to lobby', practice: 'Practice again', tournament: 'Back to the bracket' }[S.match?.mode] ?? 'Search again';
    box.innerHTML = `<button class="btn btn-gilt" id="m-again">${again}</button><button class="btn" id="m-menu">Main menu</button>`;
    setTimeout(() => $('#m-again')?.focus(), 0);
    $('#m-again').onclick = () => {
      const mode = S.match?.mode, ladder = S.match?.ladder ?? S.start?.ladder; S.match = null; S.start = null;
      if (mode === 'practice') return openPractice();
      if (mode === 'ranked' && CONFIG?.launcher && S.rpLast && S.rpLast.ladder === (ladder ?? 'purist')) return searchAgainInPractice(S.rpLast);
      goMode(mode);
      // search again from the mode's own menu, with the same ranked ladder and filters
      if (mode === 'ranked') openFilters(ladder);
      else if (mode === 'casual') { const why = gameProblem(); if (why) toast(why); else send({ t: 'mm.queue', mode }); }
    };
    $('#m-menu').onclick = () => { S.match = null; S.start = null; if (S.lobby) send({ t: 'lobby.leave' }); go('home'); };
    return;
  }
  if (phase === 'waiting') { box.innerHTML = ''; return; }
  if (phase === 'series') {
    box.innerHTML = '<button class="btn" id="m-leave-series">Leave</button>';
    $('#m-leave-series').onclick = () => { S.bridge?.send?.({ t: 'leave-series' }); endSeries('self'); };
    return;
  }
  if (phase === 'failed' || phase === 'cancel') {
    // practice (no server to abort it) or a match whose game never started: the player can always leave
    const label = phase === 'cancel' ? 'Cancel' : 'Back';
    box.innerHTML = `<button class="btn" id="m-leave">${label}</button>`;
    $('#m-leave').onclick = leaveMatch;
    return;
  }
  if (phase === 'playing' && !S.bridge?.live) {
    // No game bridge: players report the result by hand.
    const opp = S.start.players.find(p => p.id !== S.me.id);
    box.innerHTML = `<button class="btn btn-gilt" id="r-me">I won</button><button class="btn" id="r-opp">${esc(opp.username)} won</button>`;
    $('#r-me').onclick = () => { send({ t: 'match.report', matchId: S.start.matchId, winner: S.me.id }); box.innerHTML = '<p class="hint">Result sent. Waiting for your opponent to confirm.</p>'; };
    $('#r-opp').onclick = () => { send({ t: 'match.report', matchId: S.start.matchId, winner: opp.id }); box.innerHTML = '<p class="hint">Result sent. Waiting for your opponent to confirm.</p>'; };
  }
}

// ---------- game bridge (UE4SS mod in the game process) ----------
// Messages from the bridge: status, linked, battle, result, game (launcher: the preloaded game's state).
function onBridge(m) {
  const start = S.start;
  if (m.t === 'update') { showUpdate(m); return; }
  if (m.t === 'version-guard') { S.guard.local = m.state === 'ok' ? null : { code: m.state, message: m.message }; renderGuard(); return; }
  if (m.t === 'avatar-result') {
    if (m.ok && S.me) { S.me.avatar = m.avatar; noteAvatars(S.me); renderMe(); }
    else if (!m.ok) console.warn('picture upload:', m.error);
    return;
  }
  if (m.t === 'report-preview') {
    $('#report-files').innerHTML = m.files.length ? m.files.map(f => `<li>${esc(f.name)} <small>(${Math.ceil(f.size / 1024)} KB)</small></li>`).join('') : '<li>No mod logs found.</li>';
    $('#report-send').disabled = !m.files.length; return;
  }
  if (m.t === 'report') {
    if (m.ok) { $('#report-dialog').close(); $('#report-note').value = ''; toast(`Report sent (id ${m.id}). Thank you!`); }
    else { $('#report-status').textContent = 'Could not send: ' + m.error; $('#report-send').disabled = false; }
    return;
  }
  if (m.t === 'hdr-state') { renderHdr(m); return; }
  if (m.t === 'screen-setup') { openScreenSetup(m.white); return; }
  if (m.t === 'game-settings') {
    if (m.error) { gfxStatus(m.error); return; }
    renderGameGfx(m.settings);
    if (m.applied) gfxStatus('Saved. The game is restarting with the new settings.');
    return;
  }
  if (m.t === 'probe_result') { send({ ...m, t: 'mm.probe_result' }); return; }
  if (m.t === 'offer-answer') { if (S.offer?.offerId === m.offerId) answerOffer(m.accept, true); return; }
  if (m.t === 'game') { S.ctype = m.ctype ?? S.ctype; S.game = m.state; S.scene = m.scene ?? null; S.launching = !!m.launching; S.ringEdge = m.ringEdge !== false; tellGame(); renderGame(); bootUpdate(); rpGameReady(); return; }
  if (m.t === 'practice-search') { onPracticeSearch(!!m.run); return; }
  if (m.t === 'firstrun') { onFirstRun(m); return; }
  if (m.t === 'art') { onArt(m); return; }
  if (m.t === 'music') { onMusic(m); return; }
  if (m.t === 'bye') { goodbye.leave(m.ms); return; }
  // watching is not a match of mine (no S.start): these come before the match-only messages below. They were after
  // them, so a view switched in the game (Back / Tab) never reached the column: it stayed hidden (2026-12-11).
  if (m.t === 'spec-view-state') { S.watch?.onState?.(m.view, m.reason); return; }
  if (m.t === 'spec-frame') { S.commentary?.onSpecFrame(m); return; }   // the replay's frame: a commentator reports it (commentary.js)
  if (m.t === 'spec-au') { S.commentary?.onSpecAu(m); return; }         // the commentary, at the replay's frame
  if (m.t === 'obs-status') { S.commentary?.onObsStatus(m); return; }   // the OBS plugin link (Stream Tech)   // Tab / widget / Back in the game (watch.js)
  if (m.t === 'spec-done') { if (S.watch?.kind === 'lobby') S.onLobbySpec('done', m); else S.onTnSpecDone?.(m); return; }   // the replay has played out
  if (m.t === 'spec-nodata') {      // the watched fight sent no game data (bot vs bot): the bridge already stopped the replay
    if (S.watch?.kind === 'lobby' ? playNextLobbyFight() : S.watchNext?.()) return;   // its rematch waits: on to that one
    if (S.watch?.kind === 'lobby') stopLobbyWatch(true); else S.watchStop?.();
    toast(m.stalled ? 'The fight stopped coming from the players, so watching ended.' : 'This fight cannot be shown: no game data came from the players.');
    return;
  }
  if (m.t === 'window') { S.gameShown = m.state === 'show'; S.gameHeard = gameHeard(m.state); if (S.gameHeard) sfx.stopSpeaking(); music.setGameShown(S.gameHeard); look.setGameShown(S.gameShown); pauseSky(S.gameShown); if (S.gameShown) setPadNav(false); S.watch?.onWindow?.(m.state); return; }
  if (m.t === 'training') {
    if (m.state === 'loading' && S.rp) S.rp = afterChange(S.rp, m);
    if (m.state === 'loading') { showTrainingSplash({ left: nameOf(m.left), right: nameOf(m.right), stage: m.stage }); return; }   // another fighter or stage from the Practice menu
    if (m.state === 'open' && S.screen === 'training' && !S.match) showPracticeOn();
    else if (m.state === 'ended' && S.rp) rpEnded('Back from Practice.');
    else if (m.state === 'ended') {                            // one level up, on the item that opened it
      go('casual'); toast('Back from Practice.');
      setTimeout(() => $$('#practice-btn, #offline-practice').find(b => b.offsetParent)?.focus({ preventScroll: true }), 30);
    }
    return;
  }
  if (m.t === 'sound-state') { S.soundState = m; renderSound(); return; }
  if (m.t === 'owned') { S.owned = m; if (S.screen === 'select' && S.match) { buildGrid(); markCursor(); } return; }
  if (m.t === 'creation') { if (m.state === 'open') go('creation'); else if (m.state === 'ended' && S.screen === 'creation') { go('home'); toast('Back from Character Creation.'); } return; }
  if (m.t === 'error' && !S.start && S.rp && !S.match) { rpEnded(m.text); return; }
  if (m.t === 'error' && !S.start) { if (S.screen === 'training') { go('casual'); } toast(m.text); return; }   // Training did not open: off the splash
  if (!start) return;
  if (m.t === 'linked') {
    if (start.mode !== 'practice') send({ t: 'match.ready', matchId: start.matchId });
    const delay = m.delay ? ` Input delay ${m.delay} frames.` : '';
    setStatus(`Linked. Ping ${m.ping ?? '?'} ms.${delay} Preparing the battle…`);
  }
  if (m.t === 'battle') { setStatus('Fight!'); if (start.mode === 'practice') renderMatchActions('cancel'); }
  if (m.t === 'series') {
    S.series = { round: start.round ?? 0, done: null, picked: null, menu: null, pendingPick: false, seriesId: start.seriesId ?? start.matchId };
    return;
  }
  if (m.t === 'pb-open') {                                     // our overlay is up in the game (after the result)
    if (S.series) S.series.menu = start.matchId;
    setStatus('Choose in the game: Rematch, Change character, Change stage, or Leave.');
    renderMatchActions('waiting');
    return;
  }
  if (m.t === 'pb-done') {
    // both players agreed in the overlay; the server starts the new match (a request made before the server has the
    // result waits for match.result)
    if (!S.series) return;
    const me = start.players.find(p => p.side === start.side)?.id, opp = start.players.find(p => p.side !== start.side)?.id;
    S.series.picked = m.result === 'change'
      ? { kind: 'change', setup: { stage: m.setup.stage, picks: { [me]: m.setup.me, [opp]: m.setup.opp } } }
      : { kind: 'same' };
    if (S.series.done === start.matchId) send({ t: 'match.rematch', matchId: start.matchId, ...S.series.picked });
    else S.series.pendingPick = true;
    setStatus(m.result === 'change' ? 'Loading the next fight…' : 'Rematch!');
    return;
  }
  if (m.t === 'rematch') { setStatus(`Rematch ${m.round}: fight!`); return; }
  if (m.t === 'series-end') { endSeries(m.who, m.reason); return; }

  if (m.t === 'result') {
    if (S.series) S.series.menu = start.matchId;        // the after-battle overlay follows (after the win animation)
    if (start.mode === 'practice') {
      setStatus(m.winnerSide === 1 ? 'Victory.' : 'Defeat.'); renderMatchActions('done'); S.bridge?.send?.({ t: 'end' });
    } else send({ t: 'match.report', matchId: start.matchId, winner: start.players.find(p => p.side === m.winnerSide).id });
  }
  // the created fighters this PC built for the match: a failure on either PC cancels it (the lobby server decides)
  if (m.t === 'match.creations') {
    if (start.mode !== 'practice' && m.matchId === start.matchId) send({ t: 'match.creations', matchId: start.matchId, ok: !!m.ok, sides: m.sides });
    if (!m.ok) setStatus('A created fighter could not be loaded on this PC. Cancelling the match… In Steam, verify the integrity of SOULCALIBUR VI\'s files (Properties → Installed Files).');
    return;
  }
  if (m.t === 'status') setStatus(m.text);
  // lost while in the after-battle menu or waiting for the opponent's pick: the series is over, nothing to decide
  if (m.t === 'link-lost' && S.series && (S.series.done === start.matchId || S.series.menu === start.matchId)) { endSeries(m.who === 'self' ? 'self' : 'opponent', m.who === 'self' ? 'left' : 'link'); return; }
  if (m.t === 'link-lost') {
    // the bridge lost the opponent (link / GGPO) or our own game: tell the lobby server, which decides the result
    if (start.mode !== 'practice') send({ t: 'match.disconnect', matchId: start.matchId, who: m.who });
    const why = m.who === 'self' ? (m.reason === 'left' ? 'You left the match.' : 'SOULCALIBUR VI closed during the match.')
      : start.mode === 'practice' ? 'The game lost the test opponent.'
      : 'The connection to your opponent was lost.';
    setStatus(start.mode === 'practice' ? why : `${why} Waiting for the server's decision…`);
    renderMatchActions('failed');
    return;
  }
  if (m.t === 'error') {
    if (S.screen === 'match' && !S.matchDone) { setStatus(m.text); renderMatchActions('failed'); }
    else toast(m.text);
  }
}

// Launcher: one bridge connection for the whole session (game state + matches).
function openLauncherBridge() {
  if (S.replaced) return;
  const ws = new WebSocket(`${BRIDGE_URL}${BRIDGE_URL.includes('?') ? '&' : '?'}w=${Math.round(performance.timeOrigin)}`);   // when this window opened: the newest window keeps the launcher
  ws.onopen = () => {
    S.bridge = { live: true, persistent: true, send: m => ws.readyState === 1 && ws.send(JSON.stringify(m)),
      raw: b => ws.readyState === 1 && ws.bufferedAmount < 1 << 20 && ws.send(b) };   // binary: a commentator's voice (commentary.js)
    S.bridge.send({ t: 'update-check' });                             // a newer release? (once a day at most; the bridge asks GitHub)
    S.bridge.send({ t: 'game-volume', value: gameVolume() });      // the DLL applies it once the game's sound starts
    S.bridge.send({ t: 'sound', sound: gameSound() });              // levels, delay and headphone 3D sound
    S.bridge.send({ t: 'game-blur', on: bgBlur() });                // the mod applies it in the running game
    S.bridge.send({ t: 'game-smooth', on: gameSmooth() });
    S.bridge.send({ t: 'game-perf', show: gamePerf() });
    S.bridge.send({ t: 'game-aa', mode: gameAa() });
    S.bridge.send({ t: 'game-filter', value: gameFilter() });
    S.bridge.send({ t: 'stage-light', stages: stageLight() });
    for (const k of LIGHT_KEYS) S.bridge.send({ t: 'game-light', key: k, on: gameLight(k) });
    S.bridge.send({ t: 'game-shade', value: gameShade() });
    S.bridge.send({ t: 'hdr-get' });                                // the screen and its values; a new one gets its setup
    sendPads();
    S.bridge.send({ t: 'binds', binds: gameBinds() });               // the DLL builds the fighter's buttons from them
    renderGame();
  };
  ws.onmessage = ev => onBridge(JSON.parse(ev.data));
  ws.onclose = ev => {
    S.bridge = { live: false }; S.game = null; renderGame();
    if (ev.code === 4001) return launcherReplaced();   // a newer launcher window has it (4000 = replaced: reconnect, the bridge then says which is newer)
    setTimeout(openLauncherBridge, 2000);
  };
}
/** A newer launcher window took over (this one was left over, e.g. from a launcher that closed): go quiet for good. */
function launcherReplaced() {
  if (S.replaced) return;
  S.replaced = true;
  music.setGameShown(true);                                       // fades the menu music out
  const d = document.createElement('div');
  d.className = 'replaced-note';
  d.innerHTML = '<div class="frame"><h3>This window is no longer in use</h3><p>A newer Conventus launcher window is open. You can close this one.</p></div>';
  document.body.append(d);
  try { window.close(); } catch {}
}

function startBridge(start) {
  setStatus('Preparing the battle…');
  $('#match-actions').innerHTML = '';
  const srv = new URL(serverUrl().replace(/^ws/, 'http'));
  const msg = { ...start, t: 'start', ladder: start.ladder ?? S.match?.ladder, me: S.me.id, rendezvous: { host: srv.hostname, port: 7461 } };
  if (S.bridge?.persistent && S.bridge.live) { S.bridge.send(msg); return; }
  let opened = false;
  let ws;
  try { ws = new WebSocket(BRIDGE_URL); } catch { ws = null; }
  const fallback = () => {
    if (opened) return;
    S.bridge = { live: false };
    setStatus('SOULCALIBUR VI with the Conventus mod is not running on this PC. You can still link up to test the lobby flow.');
    $('#match-actions').innerHTML = '<button class="btn btn-gilt" id="m-link">Link without game (test)</button>';
    $('#m-link').onclick = () => { send({ t: 'match.ready', matchId: start.matchId }); setStatus('Waiting for your opponent to link…'); $('#match-actions').innerHTML = ''; };
  };
  if (!ws) return fallback();
  const timer = setTimeout(() => { ws.close(); fallback(); }, 1500);
  ws.onerror = () => { clearTimeout(timer); fallback(); };
  ws.onopen = () => {
    opened = true; clearTimeout(timer);
    S.bridge = { live: true, send: m => ws.readyState === 1 && ws.send(JSON.stringify(m)) };
    S.bridge.send(msg);
    setStatus('Game found. Finding your opponent on the network…');
  };
  ws.onmessage = ev => onBridge(JSON.parse(ev.data));
  ws.onclose = () => { if (S.bridge?.live) S.bridge.live = false; };
}

// ---------- game state (launcher) ----------
const GAME_TEXT = { missing: 'Game: not running', starting: 'Game: starting…', ready: 'Game: ready', loading: 'Game: loading a battle', battle: 'Game: in battle',
  busy: 'Game: in another mode', training: 'Game: Training mode', creation: 'Game: Character Creation' };
/** Launcher only: why a match can't be played right now (null = fine). */
function gameProblem() {
  if (!CONFIG?.launcher) return null;
  if (!CONFIG.modDirOk) return `Conventus mod not found (${CONFIG.modDir}). See Options.`;
  if (S.firstRun) return 'Start SOULCALIBUR VI once by itself first: go through its first-start screens to its main menu, then quit it.';
  if (!S.bridge?.live) return 'The launcher bridge is not running. Restart the launcher.';
  if (S.game === 'missing') return 'SOULCALIBUR VI is not running yet. The launcher is starting it; try again in a minute.';
  if (S.game === 'busy') return 'SOULCALIBUR VI is in another mode. Return it to its main menu, then try again.';
  if (S.game === 'training') return "Practice is open in the game. Choose Exit to launcher in its menu first.";
  if (S.game === 'creation') return "Character Creation is open in the game. Go back to the game's main menu first.";
  return null;
}
function gameText() { return !S.bridge?.live ? 'Launcher bridge offline' : (GAME_TEXT[S.game] ?? 'Game: …'); }
function renderGame() {
  const chip = $('#game-chip');
  chip.hidden = !CONFIG?.launcher;
  chip.textContent = gameText();
  chip.dataset.state = S.bridge?.live ? (S.game ?? '') : 'missing';
  renderTitle();
  if (S.screen === 'options') renderOptions();
}

// ---------- title / options ----------
function renderTitle() {
  const t = $('#title-game'); if (!t) return;
  const parts = [];
  if (CONFIG?.launcher) parts.push(gameText());
  if (S.online === false) parts.push('Server unreachable');
  else if (S.me) parts.push(`Signed in as ${S.me.username}`);
  t.textContent = parts.join(' · ');
  $('#title-version').textContent = versionLine(CONFIG);
}
function leaveTitle() { titleSaid = true; sfx.play('decide'); go(S.me || S.offline ? 'home' : 'login'); }
$('#press-start').onclick = leaveTitle;

// ---------- first run: the game has never reached its main menu here (bridge/src/firstrun.js) ----------
function onFirstRun(m) {
  const was = S.firstRun; S.firstRun = !!m.needed;
  if (S.firstRun) { if (S.screen !== 'firstrun') go('firstrun'); if (m.checked) $('#fr-status').textContent = 'No save data from the game yet. Reach its main menu once, quit it, then check again.'; }
  else if (was) { $('#fr-status').textContent = ''; go('title'); bootUpdate(); toast('SOULCALIBUR VI is set up. The launcher starts it in the background now.'); }
}
$('#fr-start').onclick = () => { S.bridge?.send?.({ t: 'firstrun-start-game' }); $('#fr-status').textContent = 'Starting SOULCALIBUR VI through Steam…'; };
$('#fr-check').onclick = () => { $('#fr-status').textContent = 'Checking…'; S.bridge?.send?.({ t: 'firstrun-check' }); };
$('#fr-exit').onclick = () => $('#exit-btn').click();

// ---------- the game's graphics settings (written to its settings file; the game restarts to apply them) ----------
const RESOLUTIONS = [[1280, 720], [1600, 900], [1920, 1080], [2560, 1440], [3840, 2160]];
function renderGameGfx(s) {
  const res = RESOLUTIONS.some(([w, h]) => w === s.width && h === s.height) ? RESOLUTIONS : [...RESOLUTIONS, [s.width, s.height]];
  $('#gfx-res').innerHTML = res.map(([w, h]) => `<option value="${w}x${h}"${w === s.width && h === s.height ? ' selected' : ''}>${w} × ${h}</option>`).join('');
  $('#gfx-mode').value = s.mode; $('#gfx-quality').value = String(s.quality); $('#gfx-vsync').value = s.vsync ? '1' : '0';
}
const gameVolume = () => Math.min(100, Math.max(0, Number(localStorage.getItem('sc6.gameVolume') ?? 100)));
function renderGameVolume() { $('#gfx-vol').value = gameVolume(); $('#gfx-vol-out').textContent = gameVolume() + '%'; }
// Options > Sound: levels per kind of sound, presets, sound delay, headphone 3D sound (ui/sound.js); the DLL applies them at once
let earList = [];                                          // the ear profiles that come with the launcher (ui/ears/index.json)
function gameSound() { let v; try { v = JSON.parse(localStorage.getItem('sc6.sound') ?? 'null'); } catch {} return normalizeSound(v); }
function saveSound(s) { s = normalizeSound(s); localStorage.setItem('sc6.sound', JSON.stringify(s)); S.bridge?.send?.({ t: 'sound', sound: s }); renderSound(); }
function renderSound() {
  const s = gameSound(), st = S.soundState;
  for (const k of [...LEVELS, 'spread', 'distance']) { $('#snd-' + k).value = s[k]; $(`#snd-${k}-out`).textContent = s[k] + '%'; }
  $('#snd-preset').value = s.preset; $('#snd-delay').value = s.delay; $('#snd-hrtf').checked = s.hrtf;
  const pick = $('#snd-profile'), ids = s.profile && !earList.includes(s.profile) ? [s.profile, ...earList] : earList;
  if (pick.options.length !== ids.length + 1) pick.innerHTML = '<option value="">Not chosen</option>' + ids.map(p => `<option value="${p}">${p.replace('irc_', 'IRC ')}</option>`).join('');
  pick.value = s.profile ?? '';
  for (const k of ['spread', 'distance']) $('#snd-' + k).disabled = !s.hrtf;
  $('#snd-status').textContent = st?.state === 'unsupported' ? 'These settings do not work with this version of the game. Game volume still does.'
    : s.hrtf && st?.state === 'surround' ? 'Turn off spatial sound in Windows to use headphone 3D sound. Two at once sound smeared.'
    : s.hrtf && st?.state === 'noprofile' ? 'The ear profile could not be read. Choose another one.'
    : st?.slower && s.delay !== 'normal' ? `The sound dropped out at that delay, so the game now uses ${st.delay} ms. Choose a delay again to retry.`
    : 'Applies at once, also in a fight, and only on this PC. Use wired headphones: wireless ones add far more delay than this saves.';
}
for (const k of LEVELS) $('#snd-' + k).oninput = e => saveSound(withLevel(gameSound(), k, Number(e.target.value)));
for (const k of ['spread', 'distance']) $('#snd-' + k).oninput = e => saveSound({ ...gameSound(), [k]: Number(e.target.value) });
$('#snd-preset').onchange = e => saveSound(withPreset(gameSound(), e.target.value));
$('#snd-delay').onchange = e => saveSound({ ...gameSound(), delay: e.target.value });
$('#snd-profile').onchange = e => saveSound({ ...gameSound(), profile: e.target.value || null });
$('#snd-hrtf').onchange = e => { if (e.target.checked && !gameSound().profile) { e.target.checked = false; openEarTest(); return; } saveSound({ ...gameSound(), hrtf: e.target.checked }); };
$('#snd-find').onclick = () => openEarTest();
fetch('ears/index.json').then(r => r.json()).then(x => { earList = x.profiles; renderSound(); }).catch(() => {});
// Find my ear profile (ui/eartest.js): four examples, the one you are on plays, a press chooses it; three times, then with and without
const earDlg = $('#eartest-dialog'), ET = ['a', 'b', 'c', 'd'].map(x => $('#et-' + x));
let ear = null;                                            // { stage, test, index, steps, ctx, hear, play, from }
const earFiles = new Map();
async function earProfile(id) { if (!earFiles.has(id)) earFiles.set(id, parseMhr(await (await fetch(`ears/${id}.mhr`)).arrayBuffer())); return earFiles.get(id); }
async function earSteps(ctx) {                             // the game's own footsteps (the bridge's sound cache), or some made here
  try {
    const m = await (await fetch('/music/index.json', { cache: 'no-store' })).json(); if (!m.steps) throw 0;
    return await Promise.all(m.steps.map(async f => { const b = await ctx.decodeAudioData(await (await fetch('/music/' + f)).arrayBuffer()), o = b.getChannelData(0); let top = 0; for (const v of o) top = Math.max(top, Math.abs(v));
      if (!(top > 0.01)) throw 0; return o.map(v => v / top * 0.5); }));
  } catch { return madeSteps(); }
}
function earStop() { for (const s of ear?.play ?? []) { try { s.src.stop(); } catch {} } if (ear) ear.play = []; }
/** Sounds in step, looping; `ear.hear` is the one you hear. */
function earLoop(sounds) {
  earStop(); const at = ear.ctx.currentTime + 0.05;
  ear.play = sounds.map((s, i) => { const b = ear.ctx.createBuffer(2, s.left.length, RATE); b.copyToChannel(s.left, 0); b.copyToChannel(s.right, 1);
    const src = ear.ctx.createBufferSource(), gain = ear.ctx.createGain(); src.buffer = b; src.loop = true; gain.gain.value = i === ear.hear ? 1 : 0; src.connect(gain).connect(ear.ctx.destination); src.start(at); return { src, gain }; });
}
function earHear(i) { ear.hear = i; ear.play.forEach((p, k) => p.gain.gain.setTargetAtTime(k === i ? 1 : 0, ear.ctx.currentTime, 0.015)); paintEarHear(); }
function paintEarHear() { ET.forEach((b, i) => b.setAttribute('aria-pressed', String(ear.stage !== 'ready' && ear.hear === i))); }
function earText(ask, text, options, ok, other, back) {
  $('#et-ask').textContent = ask; $('#et-text').textContent = text; ET.forEach((b, i) => { b.textContent = options[i] ?? ''; b.hidden = !options[i]; });
  for (const [id, t] of [['#et-ok', ok], ['#et-other', other]]) { $(id).textContent = t ?? ''; $(id).hidden = !t; } $('#et-back').hidden = !back; paintEarHear();
}
function earReady() {
  ear.stage = 'ready'; earStop();
  earText('Put on your headphones', 'Turn off spatial sound in Windows, and check that left is left. Then three quick choices.', ['Left', 'Right'], 'Start');
  $('#et-ok').focus();
}
function earSide(side) { const c = ear.ctx, s = c.createBufferSource(), b = c.createBuffer(2, ear.steps[side].length, RATE); b.copyToChannel(ear.steps[side], side); s.buffer = b; s.connect(c.destination); s.start(); }
async function earRound() {
  const run = ear, o = run.test.options(); if (!o) return earResult();
  run.stage = 'round'; run.hear = 0; earStop(); earDlg.dataset.pair = o.join(' ');
  earText(`Step ${run.test.step()} of ${run.test.total()}`, 'Someone walks around you: behind you, then past in front. Which one sounds most like that?', ['A', 'B', 'C', 'D'].slice(0, o.length), null, run.test.step() > 1 ? 'All the same' : null, run.test.step() > 1);
  ET[0].focus(); const now = run.now = {};
  const s = await Promise.all(o.map(earProfile)); if (ear !== run || run.now !== now) return;
  earLoop(s.map(e => renderPath(e, run.steps)));
}
async function earResult() {
  const run = ear, id = run.test.winner(), now = run.now = {}; run.stage = 'result'; run.hear = 0; earStop();
  earText(id.replace('irc_', 'IRC ') + ' fits you best', 'Save switches headphone 3D sound on.', ['With 3D sound', 'Without'], 'Save', null, true);
  $('#et-ok').focus(); const e = await earProfile(id); if (ear !== run || run.now !== now) return; earLoop([renderPath(e, run.steps), renderPath(null, run.steps)]);
}
async function openEarTest() {
  if (ear) return;
  let index, ctx; try { index = await (await fetch('ears/index.json')).json(); ctx = new AudioContext({ sampleRate: RATE }); } catch { toast('The ear test could not start.'); return; }
  music.setGameShown(true);                                // the menu music fades out meanwhile
  ear = { index, ctx, steps: madeSteps(), play: [], hear: 0, test: createEarTest(index.tree), from: document.activeElement?.id };
  earReady(); earDlg.showModal(); $('#et-ok').focus(); const run = ear, c = await earSteps(ctx); if (ear === run) ear.steps = c;
}
ET.forEach((b, i) => {
  b.onfocus = () => { if (ear && ear.stage !== 'ready' && ear.hear !== i) earHear(i); };
  b.onpointerenter = e => { if (e.pointerType === 'mouse' && ear && ear.stage !== 'ready') b.focus({ preventScroll: true }); };
  b.onclick = () => { if (ear.stage === 'ready') earSide(i); else if (ear.stage === 'round') { ear.test.pick(i); earRound(); } else earHear(i); };
});
$('#et-ok').onclick = () => {
  if (ear.stage === 'ready') { ear.ctx.resume(); earRound(); }
  else { saveSound({ ...gameSound(), profile: ear.test.winner(), hrtf: true }); sfx.play('decide'); toast('Ear profile saved. Headphone 3D sound is on.'); earDlg.close(); }
};
$('#et-other').onclick = () => { ear.test.same(); earRound(); };
$('#et-back').onclick = () => { ear.test.back(); earRound(); };
$('#et-cancel').onclick = () => { sfx.play('cancel'); earDlg.close(); };
earDlg.addEventListener('close', () => { const from = ear?.from; earStop(); ear?.ctx.close().catch(() => {}); ear = null; music.setGameShown(!!S.gameHeard); if (S.screen === 'options') ($('#' + (from || 'snd-find')) ?? $('#snd-find')).focus(); });
const bgBlur = () => localStorage.getItem('sc6.bgBlur') !== '0';
$('#gfx-blur').onchange = e => { localStorage.setItem('sc6.bgBlur', e.target.checked ? '1' : '0'); S.bridge?.send?.({ t: 'game-blur', on: e.target.checked }); };
// the performance panel in fights (Advanced, Troubleshooting): a switch for each number, all off at first
const PERF_KEYS = ['fps', 'ms', 'slow', 'delay'];
const gamePerf = () => PERF_KEYS.filter(k => (localStorage.getItem('sc6.perf') ?? '').split(',').includes(k));
for (const k of PERF_KEYS) $('#perf-' + k).onchange = () => { localStorage.setItem('sc6.perf', PERF_KEYS.filter(x => $('#perf-' + x).checked).join()); S.bridge?.send?.({ t: 'game-perf', show: gamePerf() }); };
// Smoother motion: fights drawn at the screen's own rate, off unless the player asks for it
const gameSmooth = () => localStorage.getItem('sc6.smooth') === '1';
$('#gfx-smooth').onchange = e => { localStorage.setItem('sc6.smooth', e.target.checked ? '1' : '0'); S.bridge?.send?.({ t: 'game-smooth', on: e.target.checked }); };
$('#gfx-vol').oninput = e => { localStorage.setItem('sc6.gameVolume', e.target.value); renderGameVolume(); S.bridge?.send?.({ t: 'game-volume', value: Number(e.target.value) }); };
function gfxStatus(text) { $('#gfx-status').textContent = text; }
const gameAa = () => (localStorage.getItem('sc6.aa') === 'steady' ? 'steady' : 'default');
$('#gfx-aa').onchange = e => { localStorage.setItem('sc6.aa', e.target.value); S.bridge?.send?.({ t: 'game-aa', mode: gameAa() }); };
const pickOf = (key, values) => { const v = localStorage.getItem(key); return values.includes(v) ? v : values[0]; };
const gameFilter = () => pickOf('sc6.filter', ['default', 'trilinear', '2', '4', '8', '16']);
$('#gfx-filter').onchange = e => { localStorage.setItem('sc6.filter', e.target.value); S.bridge?.send?.({ t: 'game-filter', value: gameFilter() }); };
// Options > Advanced > Lighting > Fighter lighting per stage (ui/stage-light.js): applies at once in the running fight
const slDlg = $('#stage-light');
function stageLight() { let v; try { v = JSON.parse(localStorage.getItem('sc6.stageLight') ?? 'null'); } catch {} return normalizeStageLight(v); }
function saveStageLight(all) { localStorage.setItem('sc6.stageLight', JSON.stringify(all)); S.bridge?.send?.({ t: 'stage-light', stages: all }); renderStageLight(); }
// Astral Chaos has its own colors, the Firelight switch: in this menu its color switch is that one
const FIRE_STAGE = 'STG004';
function setFirelight(on) { localStorage.setItem('sc6.light.fire', on ? '1' : '0'); $('#lit-fire').checked = on; S.bridge?.send?.({ t: 'game-light', key: 'fire', on }); }
const slNow = c => ({ ...stageLightOf(stageLight(), c), tint: c === FIRE_STAGE ? gameLight('fire') : stageLightOf(stageLight(), c).tint === true });
function slSet(c, v) { if (c === FIRE_STAGE) { if (gameLight('fire') !== !!v.tint) setFirelight(!!v.tint); v = { ...v, tint: false }; } saveStageLight(withStageLight(stageLight(), c, v)); }
function renderStageLight() {
  const code = $('#sl-stage').value, v = slNow(code), sug = SUGGESTED[code], { own } = picsOf(code);
  $('#sl-fighters').value = v.fighters; $('#sl-fighters-out').textContent = v.fighters + '%'; $('#sl-light').value = v.stage; $('#sl-light-out').textContent = v.stage + '%'; $('#sl-tint').checked = v.tint;
  if ($('#sl-own').getAttribute('src') !== own) $('#sl-own').src = own;
  $('#sl-now-cap').textContent = v.fighters === sug.fighters && v.stage === sug.stage && v.tint ? 'Your setting (suggested)' : v.fighters === 100 && v.stage === 100 && !v.tint ? 'Your setting (game default)' : 'Your setting';
  if (!slDrawing) { slDrawing = true; requestAnimationFrame(() => { slDrawing = false; drawStageLight(); }); }
}
// the right picture follows the sliders: mixed from the stage's pictures (mixLight), at most once a frame
let slDrawing = false;
const slPix = new Map();                                     // the shown stage's pictures: address -> promise of its pixels
function slPixels(src, { width, height }) {
  if (!slPix.has(src)) slPix.set(src, (async () => {
    const im = new Image(); im.src = src; await im.decode();
    const c = document.createElement('canvas'); c.width = width; c.height = height; const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(im, 0, 0, width, height); return g.getImageData(0, 0, width, height).data;
  })());
  return slPix.get(src);
}
async function drawStageLight() {
  const code = $('#sl-stage').value, c = $('#sl-now'), mine = Object.values(picsOf(code));
  if (!code) return;
  for (const k of [...slPix.keys()]) if (!mine.includes(k)) slPix.delete(k);
  try {
    const px = await Promise.all(mixOf(code, slNow(code)).map(p => slPixels(p, c)));
    if ($('#sl-stage').value !== code) return;               // another stage was chosen meanwhile
    const g = c.getContext('2d'), out = g.createImageData(c.width, c.height);
    mixLight(...px, slNow(code), out.data); g.putImageData(out, 0, 0);
  } catch { slPix.clear(); }                                 // a picture could not be read: the last one stays
}
function openStageLight() {
  const name = c => S.stages?.find(s => s.code === c && s.name !== c)?.name ?? STAGE_NAMES[c], pick = $('#sl-stage'), was = pick.value;
  pick.innerHTML = STAGE_CODES.map(c => `<option value="${c}">${esc(name(c))}</option>`).join(''); pick.value = was || STAGE_CODES[0];
  renderStageLight(); slDlg.showModal(); pick.focus();
}
$('#stage-light-open').onclick = openStageLight;
$('#sl-stage').onchange = renderStageLight;
for (const [id, k] of [['#sl-fighters', 'fighters'], ['#sl-light', 'stage']]) $(id).oninput = e => { const c = $('#sl-stage').value; slSet(c, { ...slNow(c), [k]: Number(e.target.value) }); };
$('#sl-tint').onchange = e => { const c = $('#sl-stage').value; slSet(c, { ...slNow(c), tint: e.target.checked }); };
$('#sl-suggested').onclick = () => { const c = $('#sl-stage').value; slSet(c, SUGGESTED[c]); };
$('#sl-reset').onclick = () => slSet($('#sl-stage').value, OWN);
$('#sl-reset-all').onclick = () => { if (gameLight('fire')) setFirelight(false); saveStageLight({}); toast('Every stage has the game\'s own lighting again.'); };
$('#sl-done').onclick = () => slDlg.close();
slDlg.addEventListener('close', () => { if (S.screen === 'options') $('#stage-light-open').focus(); });
// Options > Advanced > Lighting: the switches, off = the base game's own lighting
const LIGHT_KEYS = ['soft', 'contact', 'distant', 'ambient', 'bounce', 'glow', 'fire'];
const gameLight = k => localStorage.getItem('sc6.light.' + k) === '1';
for (const k of LIGHT_KEYS) $('#lit-' + k).onchange = e => { localStorage.setItem('sc6.light.' + k, e.target.checked ? '1' : '0'); S.bridge?.send?.({ t: 'game-light', key: k, on: e.target.checked }); };
// Lighter shadows, 0-100 in tens: only without HDR, which has its own sliders (the mod leaves it out while HDR is on)
const gameShade = () => { const v = Number(localStorage.getItem('sc6.shade')); return Number.isInteger(v) && v >= 0 && v <= 100 ? v : 0; };
function renderShade() {
  const p = S.hdr?.profile ?? {}, shade = p.shade ?? gameShade(), bright = p.bright ?? 100, at = document.activeElement?.id;
  if (at !== 'lit-shade') $('#lit-shade').value = shade; $('#lit-shade-out').textContent = shade ? shade + '%' : 'Off';
  if (at !== 'lit-bright') $('#lit-bright').value = bright; $('#lit-bright-out').textContent = bright + '%';
}
// both belong to the screen, like its HDR values (gameShade: the value from before that)
function sendPicture(k, v) {
  if (!S.hdr?.key) { if (k === 'shade') { localStorage.setItem('sc6.shade', v); renderShade(); S.bridge?.send?.({ t: 'game-shade', value: gameShade() }); } return; }
  S.hdr.profile = { ...S.hdr.profile, [k]: v }; renderShade(); S.bridge?.send?.({ t: 'hdr-set', profile: S.hdr.profile });
}
$('#lit-bright').oninput = e => sendPicture('bright', Number(e.target.value));
$('#lit-shade').oninput = e => sendPicture('shade', Number(e.target.value));
// Options > Controls: which game button each controller button presses in launcher fights (ui/binds.js). One set per PC,
// for every controller on it (the DLL reads them all, one player per PC); sent to the DLL at once, also mid-fight.
function gameBinds() { let v; try { v = JSON.parse(localStorage.getItem('sc6.binds') ?? 'null'); } catch {} return normalizeBinds(v); }
function saveBinds(b) { b = normalizeBinds(b); localStorage.setItem('sc6.binds', JSON.stringify(b)); S.bridge?.send?.({ t: 'binds', binds: b }); renderBinds(); }
function renderBinds() {
  const b = gameBinds(), grid = $('#bind-grid');
  $('#bind-on').checked = b.on; $('#bind-stick').checked = b.stick;
  if (!grid.childElementCount) grid.innerHTML = STICK_ROWS.flat().map(k => `<label class="opt-row bind-row"><span class="bind-key">${padIcon(k)}</span>`
    + `<select id="bind-${k}" data-bind="${k}" aria-label="${k} button">${ACTIONS.map(([m, t]) => `<option value="${m}">${t}</option>`).join('')}</select></label>`).join('');
  for (const [k, m] of Object.entries(b.map)) $('#bind-' + k).value = String(m);
}
$('#bind-grid').addEventListener('change', e => { const k = e.target.dataset?.bind; if (k) saveBinds({ ...gameBinds(), on: true, map: { ...gameBinds().map, [k]: Number(e.target.value) } }); });
$('#bind-on').onchange = e => saveBinds({ ...gameBinds(), on: e.target.checked });
$('#bind-stick').onchange = e => saveBinds({ ...gameBinds(), on: true, stick: e.target.checked });
$('#bind-reset').onclick = () => saveBinds(defaultBinds());
renderBinds();
// Controllers that are not Xbox-type (ui/pads.js): known ones just work; an unknown one asks for each button once, by
// itself on its first press or from Options > Controls. The mod gets the same numbers and reads them in fights.
const padDlg = $('#padsetup-dialog');
let padSetup = null;                                       // { index, id, run }
const padsSkipped = new Set();                             // cancelled: not asked again by itself until the launcher restarts
// Firefox numbers buttons in its own way: a setup made there is right for the launcher, not for the mod
function sendPads() { S.bridge?.send?.({ t: 'pads', maps: /Firefox/.test(navigator.userAgent) ? {} : savedMaps(), icons: padIconsPick(), seen: localStorage.getItem('sc6.padSeen') ?? 'xbox' }); }
// Button icons (ui/pad-icons.js): those of the controller pressed last, or the set picked in Options > Controls
const padIconsPick = () => { const v = localStorage.getItem('sc6.padIcons'); return FAMILIES.includes(v) ? v : 'auto'; };
function showPadIcons(family) {
  if (family) localStorage.setItem('sc6.padSeen', family);
  const pick = padIconsPick(), seen = localStorage.getItem('sc6.padSeen');
  document.documentElement.dataset.pad = pick !== 'auto' ? pick : FAMILIES.includes(seen) && seen !== 'auto' ? seen : 'xbox';
}
$('#pad-icons-pick').value = padIconsPick();
$('#pad-icons-pick').onchange = e => { localStorage.setItem('sc6.padIcons', e.target.value); showPadIcons(); sendPads(); };
showPadIcons();
const settablePad = () => rawGamepads().find(p => p.mapping !== 'standard' && padId(p.id));
function renderPadStatus() {
  const pads = rawGamepads(), raw = settablePad();
  $('#pad-setup').disabled = !raw;
  $('#pad-status').textContent = !pads.length ? 'Press a button on your controller to see it here.'
    : raw ? `${padName(raw.id)}: ${unknownPads([raw], savedMaps()).length ? 'not set up yet.' : 'ready.'}` : 'Your controller is ready. It needs no setup.';
}
function openPadSetup(gp) {
  padSetup = { index: gp.index, id: gp.id, run: createSetup(gp), shown: '' };
  if (!padDlg.open) padDlg.showModal();
  paintPadSetup(); $('#ps-skip').focus();
}
function paintPadSetup() {
  const { run, id } = padSetup, k = run.step(), [pic, title, where] = ASK[k], used = run.taken();
  const shown = k + used; if (shown === padSetup.shown) return; padSetup.shown = shown;
  $('#ps-ask').innerHTML = `${pic ? padIcon(pic) : ''}<span>${title}</span>`;
  $('#ps-where').textContent = where;
  $('#ps-note').textContent = used ? `That button is already ${ASK[used][1].replace(/^Press (the )?/, '')}. Hold it to skip this one.`
    : `${padName(id)} · ${run.index() + 1} of ${CONTROLS.length}. Not on your controller? Skip it, or hold a button you already pressed.`;
}
function stepPadSetup() {
  const { run, id } = padSetup;
  if (run.step()) { paintPadSetup(); return; }
  if (!run.usable()) { run.restart(); padSetup.shown = ''; paintPadSetup(); $('#ps-note').textContent = 'The launcher needs A, B and the four directions (d-pad, lever or left stick). Start again with A.'; return; }
  saveMap(padId(id), run.map()); sendPads(); sfx.play('decide'); padDlg.close(); toast('Controller ready.');
}
function pollPadSetup() {
  if (padSetup) {
    const gp = rawGamepads().find(p => p.index === padSetup.index && p.id === padSetup.id);
    if (!gp) { padDlg.close(); toast('The controller was unplugged.'); return; }
    const at = padSetup.run.index(); padSetup.run.feed(gp, performance.now());
    if (padSetup.run.index() !== at) sfx.play('move');
    stepPadSetup(); return;
  }
  if ($('dialog[open]') || gameInFront() || S.screen === 'match' || S.screen === 'training') return;
  const gp = unknownPads(rawGamepads(), savedMaps()).find(p => padId(p.id) && !padsSkipped.has(p.id) && padBusy(p));
  if (gp) openPadSetup(gp);
}
$('#pad-setup').onclick = () => { const gp = settablePad(); if (gp) openPadSetup(gp); };
$('#ps-skip').onclick = () => { padSetup.run.skip(); stepPadSetup(); };
$('#ps-again').onclick = () => { padSetup.run.restart(); paintPadSetup(); $('#ps-skip').focus(); };
$('#ps-cancel').onclick = () => { sfx.play('cancel'); padDlg.close(); };
padDlg.addEventListener('close', () => { if (padSetup) padsSkipped.add(padSetup.id); padSetup = null; renderPadStatus(); if (S.screen === 'options') $('#pad-setup').focus(); });
for (const ev of ['gamepadconnected', 'gamepaddisconnected']) addEventListener(ev, renderPadStatus);
renderPadStatus();
// Lobby: Button check (ui/btncheck.js). While it is open the controller lights the board and moves nothing in the
// launcher (pollPads); View, Esc or Close shuts it, and so does leaving the lobby (a match starting).
const btnCheck = $('#btncheck-dialog');
let bcRaf = 0;
function openButtonCheck() {
  const b = gameBinds();
  $('#bc-body').innerHTML = stickHtml(b);
  if (!btnCheck.open) btnCheck.showModal();
  cancelAnimationFrame(bcRaf);
  const frame = () => {
    bcRaf = 0;
    if (!btnCheck.open) return;
    if (S.screen !== 'lobby') { btnCheck.close(); return; }
    paintBoard(btnCheck, boardView(gamepads(), b));
    bcRaf = requestAnimationFrame(frame);
  };
  frame();
}
$('#btn-check').onclick = openButtonCheck;
$('#bc-close').onclick = () => btnCheck.close();
// render scale belongs to the screen's profile (hdr.json), so the TV and the monitor keep their own
$('#gfx-scale').onchange = () => { if (S.hdr) S.bridge?.send?.({ t: 'hdr-set', profile: hdrProfile() }); };
$('#gfx-apply').onclick = () => {
  const [width, height] = $('#gfx-res').value.split('x').map(Number);
  gfxStatus('Applying… the game restarts in the background.');
  S.bridge?.send?.({ t: 'game-settings-set', settings: { width, height, mode: $('#gfx-mode').value, quality: Number($('#gfx-quality').value), vsync: $('#gfx-vsync').value === '1' } });
};

// ---------- Screen and HDR (the bridge's hdr-agent.js; sliders apply live, the switch and the screen restart the game) ----------
function renderHdr(m) {
  if (m.error) { $('#hdr-hint').textContent = m.error; return; }
  S.hdr = m;
  const v = hdrView(m), p = m.profile;
  $('#hdr-screen').innerHTML = screenOptions(m).map(o => `<option value="${esc(o.value)}"${o.value === m.screen ? ' selected' : ''}>${esc(o.label)}</option>`).join('');
  $('#hdr-on').checked = p.on; $('#hdr-on').disabled = v.disabled;
  $('#hdr-curve').value = String(p.curve);
  $('#gfx-scale').value = String(p.scale ?? 100); $('#gfx-scale').disabled = !m.key;
  $('#hdr-opts').classList.toggle('is-off', v.disabled || !p.on);
  const box = $('#hdr-sliders'), focused = document.activeElement?.dataset?.hdr;
  if (box.children.length !== v.rows.length) {
    box.innerHTML = v.rows.map(r => `<label class="opt-row">${esc(r.label)} <output data-hdr-out="${r.k}"></output><input type="range" data-hdr="${r.k}" min="${r.min}" max="${r.max}" step="${r.step}"></label>`).join('');
    for (const el of box.querySelectorAll('input[data-hdr]')) el.oninput = () => { el.previousElementSibling.textContent = Number(el.value).toFixed(2); hdrSend(); };
  }
  for (const r of v.rows) {
    const el = box.querySelector(`input[data-hdr="${r.k}"]`);
    if (focused !== r.k) el.value = r.value;                 // the slider being moved keeps its own value
    box.querySelector(`[data-hdr-out="${r.k}"]`).textContent = r.text;
    el.disabled = v.disabled;
  }
  $('#hdr-curve').disabled = v.disabled; $('#screen-setup-open').disabled = !m.key;
  renderShade(); offerScreenSetup();
  $('#hdr-hint').textContent = m.applied ? 'Saved. The game is restarting with the new settings.' + (v.hint ? ' ' + v.hint : '') : v.hint;
}
function hdrProfile() {
  const p = { ...S.hdr.profile, on: $('#hdr-on').checked, curve: Number($('#hdr-curve').value), scale: Number($('#gfx-scale').value) };
  for (const el of $('#hdr-sliders').querySelectorAll('input[data-hdr]')) p[el.dataset.hdr] = Number(el.value);
  return p;
}
let hdrTimer = null;
function hdrSend() {                                        // sliders: at most every 100 ms, the game follows live
  if (!S.hdr || hdrTimer) return;
  hdrTimer = setTimeout(() => { hdrTimer = null; S.bridge?.send?.({ t: 'hdr-set', profile: hdrProfile() }); }, 100);
}
// The screen setup (screen-setup.js): by itself for a new screen, once the main menu is up; or from Options > Game
const screenSetup = createScreenSetup({ sound: k => sfx.play(k), skip: () => S.bridge?.send?.({ t: 'screen-setup', done: true }),
  save: profile => { S.bridge?.send?.({ t: 'hdr-set', profile }); S.bridge?.send?.({ t: 'screen-setup', done: true }); } });
let setupAsked = null;                                      // what asked for it: a control's id, '' = by itself
const setupIsDue = () => CONFIG?.launcher && setupDue({ state: S.hdr, screen: S.screen, busy: !!$('dialog[open]') || !!S.match || !!S.search || !!S.offer });
async function askScreenSetup(from) {
  if (setupAsked !== null || screenSetup.isOpen()) return;
  setupAsked = from;
  if (!await screenSetup.supported()) { setupAsked = null; S.noSetup = true; if (from) toast('The pictures need a newer graphics driver. Use the sliders here and under Lighting instead.'); return; }
  S.bridge?.send?.({ t: 'screen-setup' });                  // answers with Windows' white (0: no HDR on this screen)
  setTimeout(() => { setupAsked = null; }, 12000);
}
function offerScreenSetup() { if (!S.noSetup && setupIsDue()) askScreenSetup(''); }
function openScreenSetup(white) {
  const from = setupAsked; setupAsked = null;
  if (from === null || !S.hdr || S.match || (from ? S.screen !== 'options' : !setupIsDue())) return;
  screenSetup.open({ state: S.hdr, white, shade: gameShade(), from: from && '#' + from });
}
$('#hdr-on').onchange = () => { if (S.hdr) S.bridge?.send?.({ t: 'hdr-set', profile: hdrProfile() }); };
$('#hdr-curve').onchange = () => { if (S.hdr) S.bridge?.send?.({ t: 'hdr-set', profile: hdrProfile() }); };
$('#hdr-screen').onchange = () => { $('#hdr-hint').textContent = 'Moving the game… it restarts on that screen.'; S.bridge?.send?.({ t: 'hdr-screen', device: $('#hdr-screen').value }); };
$('#hdr-reset').onclick = () => { if (S.hdr) S.bridge?.send?.({ t: 'hdr-set', profile: { on: S.hdr.profile.on, scale: S.hdr.profile.scale } }); };
$('#screen-setup-open').onclick = () => askScreenSetup('screen-setup-open');

$('#opt-server-reset').onclick = () => {
  localStorage.removeItem('sc6.server');
  S.ws?.close(); connect(); renderOptions(); toast('Back to the default server. Reconnecting…');
};
function renderOptions() {
  $('#opt-server').value = serverUrl();
  const custom = localStorage.getItem('sc6.server');
  $('#opt-server-cur').textContent = `Connected to: ${serverUrl()}${custom ? ' (your own address)' : ' (default)'}`;
  $('#opt-server-reset').disabled = !custom;
  $('#game-gfx').hidden = !CONFIG?.launcher;
  $('#screen-gfx').hidden = !CONFIG?.launcher;
  $('#gfx-aa').value = gameAa(); $('#gfx-filter').value = gameFilter();
  if (CONFIG?.launcher) { S.bridge?.send?.({ t: 'game-settings-get' }); S.bridge?.send?.({ t: 'hdr-get' }); }
  renderGameVolume(); renderSound();
  $('#gfx-blur').checked = bgBlur(); $('#gfx-smooth').checked = gameSmooth(); for (const k of PERF_KEYS) $('#perf-' + k).checked = gamePerf().includes(k);
  for (const k of LIGHT_KEYS) $('#lit-' + k).checked = gameLight(k);
  renderShade();
  for (const t of ['sound', 'lighting', 'bars']) $(`#screen-options .tab[data-tab="${t}"]`).hidden = !CONFIG?.launcher;
  if (!CONFIG?.launcher) showTab($('#screen-options .tab[data-tab="trouble"]'));
  renderMusicOptions();
  $('#opt-show-game').disabled = !CONFIG?.launcher;
  look.render();
  $('#opt-game').textContent = !CONFIG?.launcher ? 'Game window options need the launcher (npm run launcher).'
    : CONFIG.modDirOk ? `${gameText()} · mod folder ${CONFIG.modDir}`
    : `Conventus mod not found at ${CONFIG.modDir}. Install the mod, or start the launcher with SC6_MOD_DIR set to its folder.`;
  $('#opt-game').title = $('#opt-game').textContent;
}
$('#options-form').onsubmit = e => {
  e.preventDefault();
  const srv = $('#opt-server').value.trim();
  if (srv && !validServer(srv)) { toast('The server address must look like ws://host:7460/ws.'); return; }
  if (srv && srv !== serverUrl()) { localStorage.setItem('sc6.server', srv); S.ws?.close(); connect(); toast('Server saved. Reconnecting…'); }
  else toast('Saved.');
};
$('#opt-music-on').onchange = e => { localStorage.setItem('sc6.musicOn', e.target.checked ? '1' : '0'); music.setPrefs(musicPrefs()); renderMusicOptions(); };
$('#opt-music-vol').oninput = e => { localStorage.setItem('sc6.musicVolume', e.target.value); music.setPrefs(musicPrefs()); renderMusicOptions(); };
$('#opt-chat-filter').onchange = e => { setChatFilter(e.target.checked); rerenderChats(); };
$('#opt-steam-picture').onchange = e => { setSteamPicture(e.target.checked); syncMyPicture(S, serverUrl()); };
$('#opt-sfx-on').onchange = e => { localStorage.setItem('sc6.sfxOn', e.target.checked ? '1' : '0'); sfx.setPrefs(sfxPrefs()); renderMusicOptions(); };
$('#opt-sfx-vol').onchange = () => sfx.play('move');          // a sample at the new level (mouse release)
$('#opt-sfx-vol').oninput = e => { localStorage.setItem('sc6.sfxVolume', e.target.value); sfx.setPrefs(sfxPrefs()); renderMusicOptions(); };
$('#opt-show-game').onchange = e => S.bridge?.send?.({ t: 'window', state: e.target.checked ? 'show' : 'hide' });
$('#opt-logout').onclick = () => logout();

// ---------- practice vs the test opponent (bridge only, no server) ----------
function openPractice() {
  if (!CONFIG?.launcher) { toast('Practice needs the launcher with the game (npm run launcher).'); return; }
  const why = gameProblem(); if (why) { toast(why); return; }
  if (!S.roster.length) { toast('Waiting for the fighter list from the server…'); return; }
  S.match = { id: 'practice', mode: 'practice', side: 1, opponent: { username: 'Test opponent' } };
  S.locked = false; S.start = null;
  go('select'); buildGrid(); S.cursor = 0; renderPracticeSelect(); markCursor();
}
$('#test-opponent-btn').onclick = openPractice;
$('#practice-btn').onclick = openTraining;
// Character creator = the game's own Character Creation (the bridge opens it; the game window comes forward)
function openCreator() {
  if (!CONFIG?.launcher) { toast('Character creator needs the launcher with the game (npm run launcher).'); return; }
  const why = gameProblem(); if (why) { toast(why); return; }
  if (S.game !== 'ready') { toast('SOULCALIBUR VI is still starting. Try again in a moment.'); return; }
  if (S.search) { toast('Stop searching for a match first.'); return; }
  S.bridge.send({ t: 'creation' });
  toast('Opening Character Creation in the game…');
}
$('#creator-btn').onclick = openCreator;

// ---------- offline menu and server address (login screen, launcher) ----------
// With the lobby server down (or no account yet) the launcher still offers Practice, the character creator, Options
// and Exit; the online entries are hidden until a log in. The roster comes from the launcher's own copy then.
function setOffline(on) {
  S.offline = on; document.body.classList.toggle('offline', on);
  if (on && !S.roster.length && Array.isArray(CONFIG?.roster)) S.roster = CONFIG.roster;
}
$('#login-offline').onclick = () => { setOffline(true); go('home'); };
$('#offline-login').onclick = () => { setOffline(false); go('login'); };
$('#offline-practice').onclick = openTraining;
$('#login-exit').onclick = () => $('#exit-btn').click();
$('#login-server').onclick = () => {
  const custom = localStorage.getItem('sc6.server');
  $('#server-dialog-url').value = serverUrl();
  $('#server-dialog-cur').textContent = `Now: ${serverUrl()}${custom ? ' (your own address)' : ' (default)'}${S.online ? ' · connected' : ' · not reachable'}`;
  $('#server-dialog-reset').disabled = !custom;
  $('#server-dialog-err').textContent = '';
  $('#server-dialog').showModal(); $('#server-dialog-url').focus();
};
$('#server-dialog-cancel').onclick = () => $('#server-dialog').close();
$('#server-dialog-reset').onclick = () => {
  localStorage.removeItem('sc6.server'); $('#server-dialog').close();
  S.ws?.close(); connect(); toast('Back to the default server. Connecting…');
};
$('#server-form').onsubmit = e => {
  e.preventDefault();
  const srv = $('#server-dialog-url').value.trim();
  if (!validServer(srv)) { $('#server-dialog-err').textContent = 'The address must look like ws://host:7460/ws (or wss://host/ws).'; return; }
  $('#server-dialog').close();
  if (srv !== serverUrl()) { localStorage.setItem('sc6.server', srv); S.ws?.close(); connect(); toast(`Server saved: ${srv}. Connecting…`); }
};
function renderPracticeSelect() {
  const me = S.me ?? { id: 'you', username: 'You', tier: '', rating: '' };
  renderSelect({ mode: 'practice', phase: 'practice', players: [
    { side: 1, id: me.id, username: me.username, tier: me.tier, rating: me.rating, hover: gridItems()[S.cursor].id },
    { side: 2, id: 'test', username: 'Test opponent', tier: 'Scripted', rating: '', pick: null }] });
}
function startPractice(charId, look = {}) {
  const real = S.roster.filter(c => Number.isInteger(c.gameId) && !c.dlc);
  const pick = charId === 'random' ? real[Math.floor(Math.random() * real.length)].id : charId;
  const opp = real[Math.floor(Math.random() * real.length)].id;
  const me = S.me ?? { username: 'You', tier: '' };
  S.start = { matchId: 'practice', mode: 'practice', players: [
    { side: 1, id: me.id, username: me.username, tier: me.tier, char: pick },
    { side: 2, id: 'test', username: 'Test opponent', tier: 'Scripted', char: opp }] };
  go('match'); renderVersus({ clouds: true }); setStatus('Preparing the battle…'); renderMatchActions('cancel');
  S.bridge.send({ t: 'practice', char: pick, opp, color: look.color, weapon: look.weapon });
}

// ---------- tabs with panels (Options): click, or LB / RB on a controller ----------
function showTab(btn) {
  const box = btn.closest('[data-tabs]'), root = box.parentElement;
  box.querySelectorAll('.tab').forEach(x => { x.classList.toggle('is-on', x === btn); x.setAttribute('aria-selected', x === btn); });
  root.querySelectorAll(':scope > [data-panel]').forEach(p => { p.hidden = p.dataset.panel !== btn.dataset.tab; });
  aboutOption(null);
  renderHints();
}
$$('[data-tabs] .tab').forEach(t => t.addEventListener('click', () => showTab(t)));
$$('#lb-tabs .tab').forEach(t => t.addEventListener('click', () => { S.lbLadder = t.dataset.tab; S.lbFresh = true; $('#lb-rows').innerHTML = ''; send({ t: 'leaderboard', ladder: S.lbLadder }); }));
/** Lobby: LT / RT (Z / C, Page Up / Page Down) jump between the chat, the Looking to fight list and the Not searching list; the first
 *  control there gets focus (the chat's text box, a Challenge / Watch button, else the list itself). */
function lobbyZone(dir) {
  const zones = [...$$('#screen-lobby [data-zone]')];
  if (!zones.length) return false;
  const i = zones.findIndex(z => z.contains(document.activeElement));
  const next = i < 0 ? (dir > 0 ? 0 : zones.length - 1) : (i + dir + zones.length) % zones.length;
  const z = zones[next];
  const first = z.dataset.zone === 'chat' ? $('#chat-text') : z.querySelector('button:not([hidden]):not([disabled])');
  (first ?? z).focus({ preventScroll: true });
  first?.scrollIntoView?.({ block: 'nearest' });
  renderHints();
  return true;
}
/** The page a tab belongs to: where the highlight goes once the tab is open (the tabs themselves are not highlighted by the d-pad). */
function tabPage(t) {
  if (t.dataset.tnTab) return $('#tn-panel-' + t.dataset.tnTab);
  if (t.dataset.tnSide) return $('#tn-bracket-frame');
  return S.screen === 'leaderboard' ? $('#lb-rows') : S.screen === 'login' ? $('#login-form') : [...$$(`#screen-${S.screen} [data-panel="${t.dataset.tab}"]`)].find(p => p.offsetParent) ?? null;
}
function focusPage(t) {
  const page = tabPage(t), list = focusables().filter(x => page?.contains(x));
  if (list.length) firstOption(list).focus({ preventScroll: true }); else document.activeElement?.blur();
  return list.length > 0;
}
/** The tabs of the current screen that LB / RB step through; sub: the ones for LT / RT (the sections inside a tab, a bracket's sides). */
const screenTabs = sub => [...$$(sub ? `#screen-${S.screen} :is(.sub-tabs, .tn-sides) [role=tab]` : `#screen-${S.screen} :is(.tabs:not(.sub-tabs), .tn-tabs) [role=tab]`)].filter(t => t.offsetParent !== null);
/** LB / RB (Q / E, PgUp / PgDn): the next or previous tab of the current screen (Options, login). sub: LT / RT (Z / C, PgUp / PgDn), the sections inside a tab (Options > Advanced). */
function switchTab(dir, sub = false) {
  const tabs = screenTabs(sub);
  if (tabs.length < 2) return false;
  const i = Math.max(0, tabs.findIndex(t => t.getAttribute('aria-selected') === 'true'));
  const t = tabs[(i + dir + tabs.length) % tabs.length];
  t.click(); focusPage(t);
  return true;
}

// ---------- button hints (bottom right, every screen): what each controller button does right now ----------
const HINT = { A: padIcon('A'), B: padIcon('B'), X: padIcon('X'), Y: padIcon('Y'), START: padIcon('MENU'), VIEW: padIcon('VIEW'), LBRB: padIcon('LB') + padIcon('RB'), LTRT: padIcon('LT') + padIcon('RT'), DPAD: dpadIcon('up', 'right', 'down', 'left'), LR: dpadIcon('left', 'right'), LT: padIcon('LT'), L3: '<i class="pb pb-d">L3</i>' };
const cap = (...k) => k.map(x => `<i class="pb">${x}</i>`).join('');
/** The same prompts for the keyboard ('' = no key of its own: the control is reached with WASD). In a text field the keys type. */
const KEY_HINT = new Map([[HINT.A, cap('Space')], [HINT.B, cap('Tab')], [HINT.VIEW, cap('Tab')], [HINT.DPAD, cap('W', 'A', 'S', 'D')], [HINT.LR, cap('A', 'D')], [HINT.LBRB, cap('Q', 'E')], [HINT.LTRT, cap('Z', 'C')], [HINT.X, ''], [HINT.Y, '']]);
const TYPE_HINT = new Map([[HINT.B, cap('Esc')], [HINT.LBRB, cap('PgUp', 'PgDn')], [HINT.LTRT, cap('PgUp', 'PgDn')]]);
const keyHints = (h, typing) => [...(typing ? [[cap('↑', '↓'), 'Leave the field']] : []), ...h.filter(([k, t]) => !(typing && t === 'Type')).map(([k, t]) => [(typing ? TYPE_HINT.get(k) : null) ?? KEY_HINT.get(k) ?? k, t]).filter(([k]) => k)];
/** What changes the control el: left / right a dropdown or slider, A the rest. */
function changeHint(el, press = 'Select') {
  if (el?.dataset?.filter || el?.type === 'color') return [[HINT.A, 'Change']];
  if (isValueControl(el)) return el.dataset.confirm !== undefined ? [[HINT.LR, 'Change'], [HINT.A, 'Apply']] : [[HINT.LR, 'Change']];
  return [[HINT.A, el?.type === 'checkbox' ? 'Toggle' : isTextField(el) ? 'Type' : press]];
}
function renderHints() {
  const box = $('#pad-hints'); if (!box) return;
  const el = document.activeElement, h = [];
  const dlg = $('dialog[open]:not(#osk)');
  if (osk.isOpen()) h.push([HINT.DPAD, 'Move'], [HINT.A, 'Type'], [HINT.B, 'Close'], [HINT.X, 'Delete'], [HINT.Y, 'Space'], [HINT.LT, 'Hold: Shift'], [HINT.L3, 'Caps lock'], [HINT.START, 'Done']);
  else if (dlg?.id === 'watch') {                  // the watch column covers this corner: its own hints, in the column (watch.js)
    const wh = watchHintHtml(document.body.classList.contains('pad-used'), isTextField(document.activeElement));
    if ($('#w-hint').innerHTML !== wh) $('#w-hint').innerHTML = wh;
  }
  else if (dlg?.id === 'btncheck-dialog') h.push([HINT.VIEW, 'Close']);   // every other button lights the board
  else if (dlg?.id === 'padsetup-dialog') h.push(['<i class="pb">Space</i>', 'Select'], ['<i class="pb">Tab</i>', 'Cancel']);   // its own A and B are not known yet
  else if (dlg?.id === 'screen-setup') h.push(...(el?.id === 'ss-range' ? [[HINT.LR, 'Change'], [HINT.A, $('#ss-next').textContent]] : [[HINT.A, 'Select']]), [HINT.B, $('#ss-back').hidden ? 'Skip' : 'Back']);
  else if (dlg?.id === 'rank-up') h.push([HINT.A, 'Continue']);
  else if (valueEdit?.el === el) h.push([HINT.LR, 'Change'], [HINT.A, 'Done'], [HINT.B, 'Done']);   // changing a color
  else if (dlg?.id === 'stage-light') h.push([HINT.LBRB, 'Stage'], ...changeHint(el), [HINT.Y, 'Use suggested'], [HINT.X, 'Reset stage'], [HINT.B, 'Close']);
  else if (dlg) { const de = document.activeElement; if (dlg.id === 'gallery') h.push([HINT.Y, 'More']); if (dlg.id === 'theme-editor' || dlg.id === 'downloads') h.push([HINT.LBRB, 'Tabs']);
    if (dlg.id === 'arrange') { h.push([HINT.LBRB, 'Screens']); if (look.arranging()) h.push([HINT.DPAD, look.arranging() === 'size' ? 'Size' : 'Move']); } h.push(...changeHint(de, dlg.id === 'downloads' ? 'Select' : 'Confirm'), [HINT.B, ['downloads', 'invite-dialog', 'gallery', 'gallery-menu'].includes(dlg.id) ? 'Close' : dlg.id === 'invited-dialog' ? 'Decline' : 'Cancel']); }
  else if (S.screen === 'title') h.push([HINT.A, 'Start']);
  else if (S.screen === 'training' && (S.search || S.offer)) h.push(...(S.offer ? [[HINT.A, 'Select'], [HINT.B, 'Decline']] : [[HINT.B, 'Stop searching']]));
  else if (S.screen === 'training') {}                                  // the Practice splash: nothing to press while the game loads
  else if (S.screen === 'select' && S.look) h.push([HINT.DPAD, 'Choose'], [HINT.A, S.look.step < 2 ? 'Select' : 'Confirm'], [HINT.B, 'Back']);
  else if (S.screen === 'select' && S.match?.stageStep) h.push([HINT.DPAD, 'Move'], [HINT.A, 'Choose stage'], [HINT.B, 'Change fighter']);
  else if (S.screen === 'select') { h.push([HINT.DPAD, 'Move'], [HINT.A, S.locked ? 'Locked' : 'Lock in']); if (S.locked || ['practice', 'training'].includes(S.match?.mode)) h.push([HINT.B, S.locked ? 'Change' : 'Back']); }
  else {
    if (screenTabs().length > 1) h.push([HINT.LBRB, 'Tabs']);
    if (S.screen === 'lobby') h.push([HINT.LTRT, 'Switch window']);
    if (screenTabs(true).length > 1) h.push([HINT.LTRT, 'Sections']);
    if (el?.closest?.('[data-player]')) h.push([HINT.Y, 'Player']);
    h.push(...changeHint(el));
    const sa = searchBackAction(S.search, S.offer);
    if (sa === 'cancel') h.push([HINT.B, 'Stop searching']);
    else if (sa === 'decline') h.push([HINT.B, 'Decline']);
    else if (backTarget(el) || $(`#screen-${S.screen} .back`) || S.screen === 'login' || (S.screen === 'match' && $('#m-leave'))) h.push([HINT.B, 'Back']);
  }
  const html = (S.keysLast && !osk.isOpen() ? keyHints(h, isTextField(el)) : h).map(([k, t]) => `<span>${k}${t}</span>`).join('');
  if (box.innerHTML !== html) box.innerHTML = html;
}
document.addEventListener('focusin', renderHints);
// Options: what the highlighted setting does, under the list
function aboutOption(el) {
  const page = [...$$('#options-form [data-about]')].find(p => p.parentElement.offsetParent);
  $('#opt-about').textContent = (el?.closest?.('.opt-list :is(.opt-row, .toggle-row)')?.querySelector('small') ?? page)?.textContent ?? '';
}
document.addEventListener('focusin', e => { if (S.screen === 'options') aboutOption(e.target); });
setInterval(renderHints, 400);            // dialogs opening / closing, lock state

// ---------- update banner ----------
// The bridge checks GitHub (bridge/src/updatecheck.js) and sends {t:'update', version}; Download opens the release page
// in the default browser (the bridge knows the URL), Dismiss hides this version for good. Reachable by mouse, keyboard
// and pad: both buttons are in focusables().
const inUpdateBanner = el => !!el?.closest?.('#update-banner, #guard-banner');
const inOpenDialog = el => !!el?.closest?.('dialog[open]:not(#osk)');

// ---------- version guard banner ----------
// The lobby server ({t:'version.guard'} at login, update_required / server_outdated errors) and the bridge (the game's
// mod files, {t:'version-guard'}) say when this build cannot play online. The banner stays up until it is fixed (no
// Dismiss): Download opens the GitHub releases page through the bridge. Mouse, keyboard and pad reach the button.
const GUARD_TITLES = { update_required: 'Update required', server_outdated: 'Server update needed', mismatch: 'Reinstall needed',
  restart: 'Restart the game', 'game-updated': 'Conventus update needed' };
const GUARD_DOWNLOAD = new Set(['update_required', 'mismatch', 'game-updated']);
function renderGuard() {
  const g = S.guard.server ?? S.guard.local;
  $('#guard-banner').hidden = !g;
  if (!g) return;
  $('#guard-title').textContent = GUARD_TITLES[g.code] ?? 'Update required';
  $('#guard-msg').textContent = g.message ?? '';
  $('#guard-open').hidden = !GUARD_DOWNLOAD.has(g.code);
  $('#update-banner').hidden = true;                    // the required update says it already
}
$('#guard-open').onclick = () => S.bridge?.send?.({ t: 'releases-open' });
function showUpdate(m) {
  if (!/^[0-9A-Za-z.+-]{1,40}$/.test(m.version ?? '')) return;
  if (!$('#guard-banner').hidden) return;
  $('#update-ver').textContent = 'v' + m.version;
  $('#update-banner').hidden = false;
}
$('#update-open').onclick = () => S.bridge?.send?.({ t: 'update-open' });
$('#update-dismiss').onclick = () => {
  S.bridge?.send?.({ t: 'update-dismiss' });
  $('#update-banner').hidden = true;
  if (document.activeElement && document.activeElement !== document.body && document.activeElement.offsetParent === null) document.activeElement.blur();
};

// ---------- keyboard / gamepad navigation ----------
// d-pad / stick / arrows go to the nearest control in that direction on screen (spatial-nav.js); B / Esc highlights the
// screen's Menu / return button, and on that button it leaves the screen.
function focusables(root = $(`#screen-${S.screen}`)) {
  const sel = 'button:not([disabled]), input:not([disabled]):not([type=file]), select:not([disabled]), textarea:not([disabled]), summary, a[href], .bars-card';
  // the search bar (Stop searching, a match offer's Accept / Decline) sits outside the screens: reachable by d-pad too
  const extra = root?.tagName === 'DIALOG' ? [] : [...$('#searching').querySelectorAll(sel), ...$('#update-banner').querySelectorAll(sel), ...$('#guard-banner').querySelectorAll(sel), ...$('#theme-test-bar').querySelectorAll(sel), ...(S.screen === 'friends' ? [] : [$('#friends-btn')])];
  return [...(root ? root.querySelectorAll(sel) : []), ...extra].filter(el => el.offsetParent !== null && !isTab(el));
}
/** Focus the nearest control going dir among list; nothing focused yet: the first one. true if focus moved. */
function moveFocus(list, dir, repeat = false) {
  if (!list.length) return false;
  const el = document.activeElement, cur = list.indexOf(el);
  if (isTab(el) && !el.closest('dialog') && focusPage(el)) return true;      // a tab clicked with the mouse: into its page
  if (cur < 0) { firstOption(list).focus(); return true; }
  const box = x => (x.closest('.opt-list .opt-row') || x.matches('.toggle') && x.closest('.toggle-row') || x).getBoundingClientRect();     // a switch, and a setting in a list, is its whole row
  const boxes = list.map(box), free = isValueControl(el) && el.type !== 'color';        // left / right change it: up / down reach what is beside it too
  let i = free ? rowStep(boxes, cur, dir) : -1;
  if (i < 0) i = nearestInDirection(boxes[cur], boxes.map((b, k) => (k === cur ? null : b)), dir, { wrap: !repeat });
  if (i < 0) return false;
  list[i].focus();
  return true;
}
const OPEN_LIST = CSS.supports('selector(select:open)') ? 'select:open' : null;
document.addEventListener('keydown', e => {
  // an open dropdown list has its own keys; the pad only closes it (it steps the value without the list)
  const list = OPEN_LIST && $(OPEN_LIST);
  if (list) { if (!e.isTrusted) { e.preventDefault(); list.style.display = 'none'; void list.offsetWidth; list.style.display = ''; list.focus({ preventScroll: true }); } return; }
  const dlg = $('dialog[open]:not(#osk)');
  const del = document.activeElement;
  // a text field: the keyboard's left / right move the text cursor, up / down (and the pad's d-pad) leave the field
  const inText = isTextField(del);
  const caretKey = inText && e.isTrusted && (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || (del.tagName === 'TEXTAREA' && /^Arrow/.test(e.key)));
  // a dropdown / slider: left / right change it, up / down move on; a colour: A / Enter starts changing it (value-edit.js)
  if (isValueControl(del) && !e.defaultPrevented && (S.screen !== 'select' || dlg)) {
    const a = valueKey(valueEdit?.el === del, e.key, valueKind(del));
    if (a.action !== 'nav') {
      if (e.key !== 'Tab') e.preventDefault();
      if (a.action === 'start') startValueEdit(del);
      else if (a.action === 'step') { if (del.type === 'color') look.stepColor(del, a.dir); else stepControl(del, a.dir, e.repeat, true); }
      else if (a.action === 'confirm') { if (del.type === 'color') endValueEdit(); else if (del.dataset.confirm === undefined) stepControl(del, 1); else confirmPick(del); }
      renderHints();
      return;
    }
  }
  if (['theme-editor', 'arrange', 'downloads', 'stage-light'].includes(dlg?.id) && ['TabPrev', 'TabNext', 'PageUp', 'PageDown'].includes(e.key)) {
    e.preventDefault(); (dlg.id === 'arrange' ? look.stepScreen : dlg.id === 'downloads' ? downloads.stepTab : dlg.id === 'stage-light' ? d => stepControl($('#sl-stage'), d) : look.stepTab)(['TabPrev', 'PageUp'].includes(e.key) ? -1 : 1); return;
  }
  if (dlg) {   // arrows / d-pad move between the dialog's controls (Enter = A clicks, Esc = B closes)
    if (DIRS[e.key] && !caretKey) { e.preventDefault(); if (!turnSwitch(del, e.key)) moveFocus(focusables(dlg), DIRS[e.key], e.repeat); }
    if (e.key === 'Escape' && !e.isTrusted) { if (dlg.id === 'rank-up') rankUp.press(); else dlg.close(); }   // the rank-up screen: B skips its show first
    return;
  }
  if (S.screen === 'title' && (e.key === 'Enter' || e.key === ' ') && !inUpdateBanner(del)) { e.preventDefault(); if (!S.firstRun) leaveTitle(); return; }
  if (S.screen === 'select') return;                      // the grid has its own keys
  const el = document.activeElement;
  if (['ZonePrev', 'ZoneNext'].includes(e.key)) { if (S.screen === 'lobby') { e.preventDefault(); lobbyZone(e.key === 'ZonePrev' ? -1 : 1); } else if (switchTab(e.key === 'ZonePrev' ? -1 : 1, true)) e.preventDefault(); return; }
  if (['TabPrev', 'TabNext', 'PageUp', 'PageDown'].includes(e.key)) {
    const dir = e.key === 'TabPrev' || e.key === 'PageUp' ? -1 : 1;
    if (S.screen === 'lobby') { if (!e.key.startsWith('Tab') && lobbyZone(dir)) e.preventDefault(); return; }
    if ((e.key.startsWith('Page') && switchTab(dir, true)) || switchTab(dir)) { e.preventDefault(); return; }
  }
  if (DIRS[e.key] && !caretKey && !e.defaultPrevented) {
    if (turnSwitch(el, e.key) || moveFocus(focusables(), DIRS[e.key], e.repeat)) e.preventDefault();
    else if (DIRS[e.key] === 'up' || DIRS[e.key] === 'down') e.preventDefault();
  }
  if (e.key === 'Escape' && !e.defaultPrevented) {   // a screen's own Esc (select steps) already handled it
    const back = $(`#screen-${S.screen} .back`);
    // a screen without a return button goes one level up first (the login form)
    const up = back ? null : backTarget(el);
    if (up) { e.preventDefault(); up.focus(); return; }
    // searching: B / Esc stops the search (or declines a match offer) before it goes Back
    const sa = searchBackAction(S.search, S.offer);
    if (sa) { e.preventDefault(); if (sa === 'cancel') cancelSearch(); else if (sa === 'decline') answerOffer(false); return; }
    if (S.screen === 'match' && $('#m-leave')) { e.preventDefault(); $('#m-leave').click(); return; }
    // the first press highlights Menu / return, the next one (or A / Enter) goes there
    if (back) { e.preventDefault(); if (backStep(el, back) === 'leave') back.click(); else back.focus(); }
    else if (S.screen === 'login') { e.preventDefault(); go('title'); }
  }
});
// the value being changed (A / Enter on a dropdown, slider or colour); A or B ends it and the value stays
let valueEdit = null;
// a click on a dropdown's chevron steps its value like left / right; the middle opens the list as before
document.addEventListener('mousedown', e => { const sel = e.target.closest?.('select'); if (!sel || sel.disabled || e.button !== 0) return; const r = sel.getBoundingClientRect(), side = chevronSide(e.clientX, r.left, r.width); if (!side) return; e.preventDefault(); sel.focus({ preventScroll: true }); stepControl(sel, side); });
function startValueEdit(el) { valueEdit = { el }; el.classList.add('editing'); sfx.play('move'); }
function endValueEdit() { const v = valueEdit; if (!v) return; valueEdit = null; v.el.classList.remove('editing'); }
document.addEventListener('focusout', e => { if (valueEdit?.el === e.target) endValueEdit(); });
/** A switch in a list of settings: left is off, right is on. */
function turnSwitch(el, key) {
  if (el?.type !== 'checkbox' || !el.closest('.opt-list') || !['ArrowLeft', 'ArrowRight'].includes(key)) return false;
  if (el.checked !== (key === 'ArrowRight')) el.click();
  return true;
}
/** A dropdown whose choice does something big (data-confirm: the game restarts): the keys only show the next one, A picks
 *  it, and leaving puts the old one back. */
let pending = null;
function confirmPick(el) { if (pending?.el !== el) return; const was = pending.was; pending = null; if (el.selectedIndex !== was) el.dispatchEvent(new Event('change', { bubbles: true })); }
document.addEventListener('focusout', e => { if (pending?.el === e.target) { pending.el.selectedIndex = pending.was; pending = null; } });
/** A dropdown or slider moved one step (left / right): the native list is not usable with a pad. keys: not a mouse click */
function stepControl(el, dir, repeat = false, keys = false) {
  if (el.tagName === 'SELECT') {
    const n = el.options.length, to = stepIndex(el.selectedIndex, n, dir, repeat); if (!n || to === el.selectedIndex) return;
    sfx.play('move');
    if (keys && el.dataset.confirm !== undefined) { pending ??= { el, was: el.selectedIndex }; el.selectedIndex = to; return; }
    el.selectedIndex = to;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  } else {
    const step = Number(el.step) || 1, v = Math.min(Number(el.max), Math.max(Number(el.min), Number(el.value) + dir * step));
    if (v === Number(el.value)) return;
    sfx.play('move'); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
  }
}
// Enter on a switch turns it, as A does (the browser itself only knows Space)
document.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.defaultPrevented && e.target?.type === 'checkbox') { e.preventDefault(); if (!e.repeat) e.target.click(); } });
// B / Esc that went back or cancelled something: the cancel sound (a Back button's click already made it)
document.addEventListener('keydown', e => { if (e.key === 'Escape' && (e.defaultPrevented || $('dialog[open]'))) sfx.play('cancel'); });
// Gamepad (standard mapping): d-pad / left stick = arrows, A = Enter/click, B = Escape, X / Y / Start (the on-screen
// keyboard's delete / space / done; Start is Enter elsewhere), LB / RB = tabs, LT / RT = the lobby's windows.
const PAD_KEYS = { 12: 'ArrowUp', 13: 'ArrowDown', 14: 'ArrowLeft', 15: 'ArrowRight', 0: 'Enter', 1: 'Escape', 2: 'PadX', 3: 'PadY', 9: 'PadStart', 4: 'TabPrev', 5: 'TabNext', 6: 'ZonePrev', 7: 'ZoneNext', 10: 'PadL3' };
const padPrev = {}, padHeld = {};                      // padHeld: per pad, the direction held down, since when, its last press
function padKey(key, repeat = false) {
  if (osk.isOpen()) { osk.padKey(key); return; }
  if ((key === 'PadY' || key === 'PadX') && slDlg.open) { $(key === 'PadY' ? '#sl-suggested' : '#sl-reset').click(); return; }
  if (key === 'PadY' && gallery.padMenu()) return;                     // Y in the gallery: what else can be done
  if (key === 'PadY' && pp?.padMenu(document.activeElement)) return;   // Y on a player's name: their menu
  if (key === 'PadX' || key === 'PadY' || key === 'PadL3') return;
  const el = document.activeElement;
  // Start on a text field sends its form (the chat's Send, Log in), like Enter on a keyboard
  if (key === 'PadStart' && isTextField(el) && el.form && el.form.getAttribute('method') !== 'dialog' && el.tagName !== 'TEXTAREA') { el.form.requestSubmit(); return; }
  if (key === 'PadStart') key = 'Enter';
  if (key === 'Enter' && isTextField(el)) { osk.open(el); return; }                          // A on a text field: type
  if (key === 'Enter' && isValueControl(el)) { document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); return; }   // A: start / finish changing it
  // A clicks the focused control, also inside a pop-up on the select screen (the Created fighters window, Buy DLC):
  // a synthetic Enter can't press a button there, so A did nothing in those windows (2026-12-15)
  if (key === 'Enter' && el && el !== document.body && (inUpdateBanner(el) || inOpenDialog(el) || S.screen !== 'title' && S.screen !== 'select')) { el.click(); return; }
  document.dispatchEvent(new KeyboardEvent('keydown', { key, repeat, bubbles: true, cancelable: true }));
}
/** The game, not the launcher, is what the player is using. */
const gameInFront = () => S.gameShown && !document.hasFocus();
function pollPads() {
  pollPadSetup();
  for (const gp of gamepads()) {
    if (padSetup?.index === gp.index) continue;                 // being set up again: its buttons answer the questions
    const down = {};
    for (const [b, key] of Object.entries(PAD_KEYS)) if (gp.buttons[b]?.pressed) down[key] = true;
    const [x = 0, y = 0] = gp.axes;
    if (y < -0.6) down.ArrowUp = true;
    if (y > 0.6) down.ArrowDown = true;
    if (x < -0.6) down.ArrowLeft = true;
    if (x > 0.6) down.ArrowRight = true;
    const prev = padPrev[gp.index] ?? {};
    padPrev[gp.index] = down;
    // the game window is in front (a battle, Training, Character Creation): the pad is the game's, not the launcher's.
    // Only when the launcher has lost the focus too: while the game boots the bridge marks it shown, but the launcher
    // covers it and has the focus (the title screen's A must work then; 0.2.0-alpha retest)
    if (gameInFront()) continue;
    if (btnCheck?.open) {                          // Button check: the pad lights its board; View closes it
      down.PadView = !!gp.buttons[8]?.pressed;
      if (down.PadView && !prev.PadView) btnCheck.close();
      continue;
    }
    if (osk.isOpen()) osk.setHeld((gp.buttons[6]?.value ?? 0) > 0.5 || !!gp.buttons[6]?.pressed);   // LT held: Shift
    const ry = gp.axes[3] ?? 0;                    // right stick: scroll the list on screen (there are no scroll bars)
    const fresh = Object.keys(down).filter(key => !prev[key]);
    if (fresh.length || Math.abs(ry) > 0.25) { S.keysLast = false; setPadNav(true); }
    if (fresh.length) { const f = padFamily(gp.id); if (f !== localStorage.getItem('sc6.padSeen')) { showPadIcons(f); sendPads(); } }
    for (const key of fresh) padKey(key);
    // a direction held down presses again and again (menus, lists, sliders)
    const now = performance.now(), dir = fresh.find(k => DIRS[k]) ?? (down[padHeld[gp.index]?.key] ? padHeld[gp.index].key : null);
    if (!dir) delete padHeld[gp.index];
    else if (fresh.includes(dir)) padHeld[gp.index] = { key: dir, from: now, at: now };
    else { const h = padHeld[gp.index]; if (holdRepeats(now - h.from, now - h.at, document.activeElement?.type === 'range')) { h.at = now; padKey(dir, true); } }
    if (Math.abs(ry) > 0.25) padScroll(ry * 18);
  }
  requestAnimationFrame(pollPads);
}
/** Pad or arrow keys in use, and at the start: the mouse lets go of the launcher (pointer hidden, nothing highlighted or
 *  moved under it) so only their selection shows; moving the mouse takes it back. pad-used: it is the pad, for the hints. The launcher page only: the game's own cursor is untouched. */
let padNavAt = null;
function setPadNav(on, pad = on) {
  if (on) padNavAt = null;
  document.body.classList.toggle('pad-nav', on); document.body.classList.toggle('pad-used', pad);
}
setPadNav(true);
addEventListener('mousemove', e => {
  if (!document.body.classList.contains('pad-nav')) return;
  // a real move (a few pixels), not the jitter or the synthetic move a layout change can cause
  padNavAt ??= { x: e.screenX, y: e.screenY };
  if (Math.abs(e.screenX - padNavAt.x) + Math.abs(e.screenY - padNavAt.y) > 6) { setPadNav(false); followMouse(document.elementFromPoint(e.clientX, e.clientY)); }
}, { capture: true });
addEventListener('mousedown', () => setPadNav(false), { capture: true });
/** The right stick scrolls the scrollable box nearest the focus (else the first one on screen or in the open dialog,
 *  else the page). */
function padScroll(dy) {
  const root = $('dialog[open]:not(#osk)') ?? $(`#screen-${S.screen}`);
  if (!root) return;
  const canScroll = el => el && el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(el).overflowY);
  let el = document.activeElement;
  while (el && el !== root && !canScroll(el)) el = el.parentElement;
  if (!canScroll(el)) el = [root, ...root.querySelectorAll('*')].find(x => x.offsetParent !== null && canScroll(x));
  if (el) el.scrollBy(0, dy); else window.scrollBy(0, dy);   // a long page (the leaderboard) scrolls as a whole
}
requestAnimationFrame(pollPads);

// ---------- utils ----------
function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
let toastTimer;
function toast(text) { const t = $('#toast'); t.textContent = text; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 3500); }

// ---------- exit (launcher) ----------
$('#exit-btn').onclick = () => { goodbye.prepare(); const d = $('#exit-dialog'); d.showModal(); $('#exit-no').focus(); };
$('#exit-no').onclick = () => $('#exit-dialog').close();
$('#exit-yes').onclick = () => {
  $('#exit-dialog').close();
  goodbye.show();
  if (S.bridge?.live) S.bridge.send({ t: 'quit', hold: HOLD_MS }); else setTimeout(() => window.close(), HOLD_MS);
};

// ---------- game boot progress (launcher) ----------
// Follows the game's real boot steps (scene names from the mod); inside a step the bar eases forward using the times
// measured on 2026-11-25 (engine ~8 s, logos skipped in ~4 s, title loading ~15 s).
const BOOT = {
  launch:    { from: 0,  to: 8,  secs: 4,  text: 'Starting SOULCALIBUR VI' },
  engine:    { from: 8,  to: 30, secs: 8,  text: 'Loading the game engine' },
  load:      { from: 30, to: 44, secs: 3,  text: 'Loading the game' },
  logos:     { from: 44, to: 52, secs: 4,  text: 'Skipping the intro' },
  title:     { from: 52, to: 92, secs: 15, text: 'Loading save data and menus' },
};
let bootPhase = null, bootSince = 0, bootTimer = null;
function bootPhaseNow() {
  if (!CONFIG?.launcher || !S.bridge?.live) return 'off';
  if (S.game === 'missing') return S.launching ? 'launch' : 'off';
  if (S.game !== 'starting') return 'done';
  const sc = S.scene ?? '';
  if (!sc) return 'engine';
  if (/^Title/.test(sc)) return 'title';
  if (/^Advertise/.test(sc)) return 'logos';
  return 'load';                                            // none, InitScene
}
function bootUpdate() {
  const ph = bootPhaseNow();
  if (ph !== bootPhase) { bootPhase = ph; bootSince = Date.now(); }
  const box = $('#boot'), mini = $('#boot-mini');
  // Press Start only once the game is ready behind the launcher (bar full, game parked on its main menu)
  const ps = $('#press-start'), wasHidden = ps.hidden;
  ps.hidden = !S.configTried ? true : !!CONFIG?.launcher && (ph !== 'done' && ph !== 'off' || (!S.bridge?.live && performance.now() < 4000));
  if (wasHidden && !ps.hidden && S.screen === 'title') ps.focus({ preventScroll: true });
  if (ph === 'off') { box.hidden = true; mini.hidden = true; clearInterval(bootTimer); bootTimer = null; return; }
  let pct, text;
  if (ph === 'done') { pct = 100; text = 'Game ready'; }
  else {
    const b = BOOT[ph], t = (Date.now() - bootSince) / 1000;
    pct = b.from + (b.to - b.from) * (1 - Math.exp(-2.2 * t / b.secs));
    text = b.text + '…';
  }
  box.hidden = false; box.classList.toggle('done', ph === 'done');
  $('#boot-fill').style.transform = `scaleX(${pct / 100})`;
  $('#boot-text').textContent = text; $('#boot-pct').textContent = `${Math.floor(pct)}%`;
  mini.hidden = ph === 'done'; mini.querySelector('i').style.transform = `scaleX(${pct / 100})`; mini.title = text;
  if (ph === 'done') { clearInterval(bootTimer); bootTimer = null; }
  else if (!bootTimer) bootTimer = setInterval(bootUpdate, 250);
  sayTitle();
}
/** "Soul Calibur VI. The legend will never die.": the game's announcer, once per launcher start, when the game has loaded and the title screen shows. */
let titleSaid = false;
function sayTitle() {
  if (titleSaid || !CONFIG?.launcher || S.screen !== 'title' || S.gameShown || S.game !== 'ready' || !S.voice?.title?.length) return;
  titleSaid = true; sfx.speak(S.voice.title, { delay: 0.3 });
}

// ---------- background: moonlit valley ----------
// The scene itself is painted by scene.js; this only decides whether anything may move (GPU or not).
function softwareRendering() {           // drawn on the graphics card? (WebGL renderer) - if not, nothing moves (body.lowfx)
  try {
    const gl = document.createElement('canvas').getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return /SwiftShader|Basic Render|llvmpipe|Software/i.test(ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : '');
  } catch { return true; }
}
if (softwareRendering()) document.body.classList.add('lowfx');
// the launcher gets the screen back from the game (it faded to black and hid): fade in from black
window.addEventListener('focus', () => {
  if (!CONFIG?.launcher || S.screen === 'title' && !S.me) return;
  document.body.classList.remove('fadein'); void document.body.offsetWidth; document.body.classList.add('fadein');
  setTimeout(() => document.body.classList.remove('fadein'), 500);
});
// ---------- start-up ----------
(async () => {
  try {
    const r = await fetch('/config.json', { cache: 'no-store' });
    if (r.ok) { CONFIG = await r.json(); BRIDGE_URL = `ws://${location.host}`; }
  } catch {}
  if (CONFIG?.launcher) {
    document.body.classList.add('launcher'); $('#exit-btn').hidden = false; $('#report-home').hidden = false; openLauncherBridge();
    installLockdown();                                     // an app window: no zoom, reload, dev tools, back, context menu...
    // the window is closing (Alt+F4, the taskbar): the bridge closes the game right away instead of waiting to see
    // whether the window comes back (bridge/src/agent.js orphaned)
    addEventListener('pagehide', () => { try { navigator.sendBeacon('/closing', ''); } catch {} });
  }
  S.configTried = true;
  renderGame(); go('title'); connect(); bootUpdate(); setTimeout(bootUpdate, 4100);   // Press Start: see bootUpdate
})();

installTournament({ S, H, $, send, esc, go, toast, gameProblem, onScreen, srvRendezvous });
installFriends({ S, H, $, send, esc, go, toast, onScreen, playerLink });
installAccountDelete({ S, H, $, send, toast, logout, clearToken, serverUrl });
// the rank-up screen (rankup.js); Ctrl+Shift+U shows a preview of it (the next rank on each press) without touching
// matchmaking, for trying the look on a PC that isn't ranking up
const rankUp = installRankUp({ $, esc, sfx, motionOk, gameInFront: () => gameInFront() });
let rankUpPreview = null;
document.addEventListener('keydown', e => {
  if (!e.ctrlKey || !e.shiftKey || e.altKey || String(e.key).toLowerCase() !== 'u') return;
  e.preventDefault();
  const info = previewRankUp(rankUpPreview, LADDER_NAME); rankUpPreview = info.name;
  rankUp.show(info);
});
pp = installProfilePage({ S, H, $, send, esc, toast, avatarHtml, badgeHtml, badgeName, rankIcon: rankBadge, LADDER_NAME });

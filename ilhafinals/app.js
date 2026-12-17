import { EDITIONS, nextTeam, options, summary, validateLive, validateResult, winner } from './model.js';
import { createSession } from './session.js';
import { createScreenAwake } from '/lagercup/screen-awake.js';

const $ = id => document.getElementById(id);
const teams = ['blue', 'red'];
// Os identificadores do placar são estáveis, mesmo quando as equipes mudam de cor.
const edition = document.documentElement.dataset.edition;
const config = EDITIONS[edition];
const { title, teams: TEAMS, path, matchCount, playerLimit, bonusPoints, captains } = config;
const bonusButton = $('beer-bonus');
const { leave, readBoard, saveAction, unlock } = createSession(edition);
const number = n => String(n).padStart(2, '0');
const tv = new URLSearchParams(location.search).get('tv') === '1';
const dialog = $('editor');
let board = null;
let admin = false;
let busy = false;
let reading = false;
let noticeTimer;
let edit = null;

if (tv) {
  document.body.classList.add('tv');
  $('television').href = path;
  $('television').querySelector('span').textContent = 'Sair da TV';
  const awake = createScreenAwake();
  awake.setEnabled(true);
  document.addEventListener('pointerdown', () => awake.retry());
}

function message(text) {
  clearTimeout(noticeTimer);
  $('notice').textContent = text;
  $('notice').hidden = false;
  noticeTimer = setTimeout(() => { $('notice').hidden = true; }, 5000);
}

const fullscreen = $('fullscreen');
if (fullscreen) {
  const root = document.documentElement;
  const active = () => Boolean(document.fullscreenElement || document.webkitFullscreenElement);
  const syncFullscreen = () => {
    const label = active() ? 'Sair da tela cheia' : 'Tela cheia';
    fullscreen.classList.toggle('enabled', active());
    fullscreen.title = label;
    fullscreen.querySelector('span').textContent = label;
  };
  const unavailable = () => message('Use a opção de tela cheia do navegador neste dispositivo.');
  fullscreen.onclick = async () => {
    const exit = active();
    const toggle = exit ? document.exitFullscreen || document.webkitExitFullscreen
      : root.requestFullscreen || root.webkitRequestFullscreen;
    if (!toggle) return unavailable();
    try {
      await toggle.call(exit ? document : root);
    } catch {
      unavailable();
    }
  };
  document.addEventListener('fullscreenchange', syncFullscreen);
  document.addEventListener('webkitfullscreenchange', syncFullscreen);
  document.addEventListener('webkitfullscreenerror', unavailable);
  syncFullscreen();
}

function renderPoints(stats) {
  $('status').textContent = stats.champion ? `Campeã · Equipe ${title[stats.champion]}` : 'Placar geral';
  if (bonusButton) {
    const awarded = board?.bonus?.team;
    bonusButton.hidden = !admin || !board || tv;
    bonusButton.textContent = awarded ? 'Editar BEER SCORE' : 'BEER SCORE +3';
    $('bonus-credit').hidden = !awarded;
    $('bonus-credit').textContent = awarded ? `BEER SCORE · +${bonusPoints} ${title[awarded]}` : '';
  }
  const side = team => {
    const { games, wins, points } = stats[team];
    return `<div class="side ${team}">
      <div><span class="label">Equipe</span><h2>${title[team]}</h2>
      <p>${games} game${games === 1 ? '' : 's'} <span>·</span> ${wins} vitória${wins === 1 ? '' : 's'}</p></div>
      <b>${board ? points : '–'}</b></div>`;
  };
  $('points').innerHTML = side('blue') + '<span class="versus">×</span>' + side('red');
  $('progress').innerHTML = `<div aria-hidden="true">${Array.from({ length: matchCount }, (_, i) =>
    `<i class="${i < stats.completed ? winner(board.matches[i].score) : ''}"></i>`).join('')}</div>
    <span>${stats.completed} de ${matchCount} jogos</span>`;
}

function names(pair, team, stacked = false) {
  return pair.map(id => `<span>${TEAMS[team][id]}</span>`).join(stacked ? '' : ' / ');
}

function roster(team, stats, current) {
  const rows = TEAMS[team].map((name, id) => {
    const count = stats[team].counts[id];
    const playing = current?.[team]?.includes(id);
    return `<li class="${playing ? 'playing' : ''}"><b>${name}</b>
      ${captains?.[team] === id ? '<span class="captain" title="Capitão" aria-label="Capitão">C</span>' : ''}
      ${playing ? `<small>${current.startedAt ? 'Em jogo' : edition === 'fem' ? 'Na dupla' : 'Escalado'}</small>` : ''}
      <span class="pips" aria-hidden="true">${Array.from({ length: playerLimit }, (_, i) => i + 1).map(n => `<i class="${n <= count ? 'done' : playing && n === count+1 ? 'now' : ''}"></i>`).join('')}</span>
      <span class="count">${count}/${playerLimit}</span></li>`;
  });
  $(team).innerHTML = `<div class="section-head"><h2>Equipe ${title[team]}</h2><span>Jogos</span></div><ul>${rows.join('')}</ul>`;
}

function matchView(stats, current, matches) {
  if (!board) return '<h2>Carregando confronto…</h2>';
  const correct = admin && !current && stats.completed
    ? `<button class="link" data-action="correct">Corrigir jogo ${number(stats.completed)}</button>` : '';
  if (stats.completed === matchCount && !stats.champion) {
    return `<span class="label">Resultado final</span><h2>Empate geral</h2>
      <p>${stats.blue.points} pontos e ${stats.blue.wins} vitórias para cada equipe.</p>${correct}`;
  }
  if (stats.champion) {
    const tied = stats.blue.points === stats.red.points;
    return `<span class="label">Resultado final</span><h2 class="champion ${stats.champion}">Equipe ${title[stats.champion]}</h2>
      <h3>Campeã do Ilha Finals 2026</h3><p>${tied ? 'Desempate por vitórias · ' : ''}${stats[stats.champion].wins} vitórias em ${matchCount} jogos</p>${correct}`;
  }
  const active = !!current?.startedAt;
  const first = stats.completed === 0;
  const turn = nextTeam(matches, config);
  const tieBreak = edition === 'masc' && active && current.score.every(value => value === 5);
  const state = active ? (tieBreak ? 'Tie-break' : 'Em quadra') : !turn ? 'Duplas definidas' : first ? 'Às cegas' : 'Escalação';
  const pair = (team, i) => {
    const ready = current?.[team+'Ready'];
    const players = current?.[team];
    const eligible = turn === 'both' || turn === team;
    let content;
    if (players) content = `<strong>${names(players,team,true)}</strong>`;
    else if (ready) content = '<strong class="sealed">✓ Dupla em sigilo</strong>';
    else if (eligible && !tv) content = `<button class="btn pick" data-action="lineup" data-team="${team}">Escalar ${title[team]}</button>`;
    else content = `<strong class="waiting">${eligible ? 'A definir' : 'Aguardando a vez'}</strong>`;
    return `<div class="duo ${team}"><span class="label">${title[team]}</span>${content}</div>
      <b class="games">${active ? current.score[i] : '–'}</b>`;
  };
  let instruction;
  if (active) instruction = tieBreak ? 'Até 7 pontos, com dois de diferença'
    : 'Primeira dupla a 6 games vence';
  else if (!turn) instruction = 'Tudo pronto para começar';
  else if (first) instruction = 'As duplas aparecem juntas após as duas confirmações.';
  else if (!current) instruction = `A ${title[turn]} venceu o jogo anterior e escala primeiro.`;
  else instruction = `Agora é a vez da equipe ${title[turn]} escolher.`;
  const controls = admin && !turn
    ? `<button class="btn primary" data-action="${active ? 'score' : 'start'}">${active ? 'Editar placar' : 'Iniciar jogo'}</button>`
    : `<p class="hint">${instruction}</p>`;
  const clear = admin && current && !active ? '<button class="link" data-action="clear">Refazer escalação</button>' : '';
  return `<div class="section-head"><h2>Jogo ${number(stats.completed + 1)} <small>/ ${number(matchCount)}</small></h2>
    <span class="badge ${active ? 'live' : ''}">${state}</span></div>
    <div class="court">
      ${pair('blue',0)}<span class="cross">×</span>${pair('red',1)}
    </div>
    <div class="guidance">${controls}${clear}${correct}</div>
    <div class="awards"><span>1 ponto por game</span><b>+3 pela vitória</b></div>`;
}

function historyView(matches, stats) {
  $('total').textContent = `${stats.completed} de ${matchCount} encerrados`;
  const rows = matches.filter(m => m.finished).map((m, i) => {
    const [a,b] = m.score;
    const won = winner(m.score);
    const result = `<div class="final"><b class="blue ${a>b ? 'won' : ''}">${a}</b> × <b class="red ${b>a ? 'won' : ''}">${b}</b></div>`;
    return `<div class="row"><span class="no">${number(i+1)}</span>
      <div class="result blue ${won==='blue' ? 'won' : ''}">${names(m.blue,'blue')}<small>+${a+(won==='blue'?3:0)} pts</small></div>
      ${result}
      <div class="result red ${won==='red' ? 'won' : ''}">${names(m.red,'red')}<small>+${b+(won==='red'?3:0)} pts</small></div></div>`;
  });
  $('history').innerHTML = rows.reverse().join('') || '<p>Os resultados e os pontos de cada equipe aparecem aqui ao fim de cada jogo.</p>';
}

function render() {
  const matches = board?.matches ?? [];
  const stats = summary(matches, config, board?.bonus);
  const current = matches[stats.completed];
  renderPoints(stats);
  for (const team of teams) roster(team, stats, current);
  $('match').innerHTML = matchView(stats, current, matches);
  historyView(matches, stats);
  $('organize').classList.toggle('enabled', admin);
  $('organize').querySelector('span').textContent = admin ? 'Sair da organização' : 'Organizar';
}

function update(snapshot) {
  if (!snapshot || !Array.isArray(snapshot.matches) || !Number.isInteger(snapshot.revision)) {
    throw new Error('Não foi possível ler o placar.');
  }
  if (snapshot.matches.some(m => m.finished ? validateResult(m.score, config) : validateLive(m.score, config)) ||
      (snapshot.bonus && (!bonusPoints || !teams.includes(snapshot.bonus.team)))) {
    throw new Error('Formato de placar incompatível.');
  }
  if (!board || snapshot.revision > board.revision) {
    board = snapshot;
    if (dialog.open && edit?.action !== 'pin' && edit?.revision !== board.revision) {
      dialog.close();
      message('O placar mudou em outro dispositivo. Confira o jogo e tente novamente.');
    }
    render();
  }
  $('connection').textContent = 'Placar conectado';
  $('connection').className = 'connected';
  $('retry').hidden = true;
  $('sync').textContent = 'Atualizado às ' + new Date().toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo' });
}

async function refresh() {
  if (reading || busy) return;
  reading = true;
  try {
    const snapshot = await readBoard();
    if (!busy) update(snapshot);
  } catch {
    $('connection').textContent = board ? 'Sem conexão · último placar' : 'Placar indisponível';
    $('connection').className = 'offline';
    $('retry').hidden = false;
    if (!board) $('match').innerHTML = '<h2>Sem conexão com o placar</h2><p>Você ainda pode consultar as equipes e o regulamento.</p>';
  } finally { reading = false; }
}

function showEditor(action, team) {
  const matches = board?.matches ?? [];
  const last = matches.at(-1);
  const n = summary(matches, config).completed + 1;
  edit = { action, team, revision: board?.revision };
  let heading, body, label;
  if (action === 'pin') {
    heading = 'Organizar o Ilha Finals';
    body = `<label>Senha do torneio<input name="pin" type="password" inputmode="numeric" required
      placeholder="4 dígitos" maxlength="4" pattern="[0-9]{4}" autocomplete="off" autofocus></label>`;
    label = 'Entrar';
  } else if (action === 'lineup') {
    const turn = nextTeam(matches, config);
    if (!board || (turn !== 'both' && turn !== team)) return message('Confira a vez de escalar no placar.');
    heading = `Escalar ${title[team]} · Jogo ${number(n)}`;
    edit.players = options(matches, team, config);
    const text = n === 1 ? 'A escolha fica em sigilo até as duas equipes confirmarem.' :
      last && !last.finished ? `A outra dupla é ${names(last[team === 'blue' ? 'red' : 'blue'], team === 'blue' ? 'red' : 'blue')}.` :
      'A outra equipe verá a dupla assim que você confirmar.';
    body = `<p>${text}</p><div class="choices ${team}">${edit.players.map(p =>
      `<label><input type="checkbox" name="player" value="${p.id}" ${p.required ? 'checked' : ''}>
       <span>${p.name}${captains?.[team] === p.id ? ' (C)' : ''}</span><small></small><b>${p.count}/${playerLimit}</b></label>`).join('')}</div>
       <p id="lineup-info" role="status"></p>`;
    label = 'Confirmar dupla';
  } else if (action === 'bonus') {
    if (!admin || !board || !bonusPoints) return;
    const previous = board.bonus?.team;
    heading = 'BEER SCORE · +3 pontos';
    const explanation = previous ? `A equipe ${title[previous]} já recebeu o bônus. Você pode transferir ou remover os 3 pontos.` :
      'Confira o ranking na TV do bar e escolha a equipe do atleta em primeiro lugar. O bônus vale uma única vez no torneio.';
    const choices = teams.map(t => `<label class="${t}">
      <input type="radio" name="bonus" value="${t}" ${previous === t ? 'checked' : ''}>
      <span>Equipe ${title[t]}</span><b>+3</b></label>`);
    if (previous) choices.push('<label><input type="radio" name="bonus" value="remove"><span>Remover bônus</span></label>');
    body = `<p>${explanation}</p><div class="bonus-options">${choices.join('')}</div>`;
    label = 'Confirmar bônus';
  } else if (action === 'clear') {
    heading = 'Refazer escalação?';
    body = '<p>As escolhas deste jogo serão apagadas para as duas equipes. Os resultados anteriores serão mantidos.</p>';
    label = 'Refazer escalação';
  } else if (action === 'score' || action === 'correct') {
    heading = `${action === 'correct' ? 'Corrigir' : 'Placar'} · Jogo ${number(matches.length)}`;
    body = teams.map((t,i) => `<fieldset class="${t}"><legend>${title[t]} · ${names(last[t], t)}</legend>
      <div>${[0,1,2,3,4,5,6].map(value => `<label><input type="radio" name="${t}" value="${value}" ${last.score[i] === value ? 'checked' : ''}><span>${value}</span></label>`).join('')}</div>
      </fieldset>`).join('') + '<p id="score-info"></p>';
    label = 'Salvar placar';
  } else return;
  $('dialog-title').textContent = heading;
  $('fields').innerHTML = body;
  $('submit').textContent = label;
  $('error').hidden = true;
  validate();
  dialog.showModal();
}

function selected() {
  return [...$('fields').querySelectorAll('input[name="player"]:checked')].map(el => Number(el.value));
}

function score() {
  return teams.map(t => Number($('form').elements.namedItem(t).value));
}

function validateScoreEditor(action) {
  const values = score();
  const resultError = validateResult(values, config);
  const final = !resultError;
  const error = final ? '' : action === 'correct' ? resultError : validateLive(values, config);
  const [a,b] = values;
  const side = winner(values);
  const hint = edition === 'masc' && values.every(value => value === 5)
    ? 'Tie-break até 7 pontos, com dois de diferença. Marque 6 para a dupla vencedora.'
    : 'Salve a parcial ou marque 6 para encerrar o jogo.';
  $('score-info').textContent = error || (final
    ? `${title[side]} vence · ${title.blue} +${a+(side==='blue'?3:0)} pts · ${title.red} +${b+(side==='red'?3:0)} pts`
    : hint);
  $('score-info').classList.toggle('invalid', !!error);
  $('submit').textContent = action === 'correct' ? 'Salvar correção' : final ? 'Encerrar jogo' : 'Salvar parcial';
  return !error;
}

function validateLineup() {
  const ids = selected();
  const [first, second] = ids;
  const { players, team } = edit;
  const hint = $('lineup-info');
  let reserved = false;
  for (const input of $('fields').querySelectorAll('input[name="player"]')) {
    const player = players[Number(input.value)];
    const previous = ids.length === 1 && !input.checked
      ? board.matches.findIndex(m => m.finished && m[team].includes(first) && m[team].includes(player.id)) : -1;
    let reason = '';
    if (player.required) reason = 'Obrigatório';
    else if (player.count === playerLimit) reason = 'Completo';
    else if (previous >= 0) reason = `Dupla do jogo ${number(previous + 1)}`;
    else if (player.disabled || (ids.length === 1 && !input.checked && !players[first].partners.includes(player.id))) {
      reason = 'Reservado';
      reserved = true;
    }
    input.disabled = !!reason || (!input.checked && ids.length === 2);
    input.closest('label').querySelector('small').textContent = reason;
  }
  if (players.every(p => p.disabled)) hint.textContent = 'Não há dupla disponível. Confira os jogos anteriores.';
  else if (players.some(p => p.required)) hint.textContent = `Os nomes obrigatórios garantem ${playerLimit} jogos por atleta, sem repetir dupla.`;
  else if (reserved) hint.textContent = `As outras combinações ficam reservadas para todos terem ${playerLimit} parceiros diferentes.`;
  else if (ids.length === 2) hint.textContent = 'Desmarque um atleta para trocar a dupla.';
  else if (ids.length === 1) hint.textContent = `Escolha um novo parceiro para ${players[first].name}.`;
  else hint.textContent = 'Escolha dois atletas. Vale jogar em sequência, sem repetir a dupla.';
  return ids.length === 2 && players[first].partners.includes(second);
}

function validate() {
  const { action } = edit;
  let invalid = false;
  if (action === 'lineup') {
    invalid = !validateLineup();
  } else if (action === 'bonus') {
    const choice = $('form').elements.bonus.value;
    invalid = !choice || choice === board.bonus?.team;
    $('submit').textContent = choice === 'remove' ? 'Remover os 3 pontos'
      : !invalid ? `Confirmar +3 para ${title[choice]}` : 'Confirmar bônus';
  } else if (action === 'score' || action === 'correct') {
    invalid = !validateScoreEditor(action);
  }
  $('submit').disabled = busy || invalid;
}

function mode(value) {
  admin = value;
  if (!admin) leave();
  render();
}

function open(action, team) {
  if (tv || busy) return;
  if (!admin) return showEditor('pin', team);
  if (action === 'organize') return;
  if (action === 'start') return send('start',{},board.revision);
  showEditor(action,team);
}

async function send(action,payload,revision) {
  busy = true;
  $('submit').disabled = true;
  $('close').disabled = true;
  try {
    const snapshot = await saveAction(action,payload,revision);
    dialog.close();
    update(snapshot);
  } catch (error) {
    dialog.close();
    if ([401,403].includes(error.status)) mode(false);
    message(error.message);
  } finally {
    busy = false;
    $('close').disabled = false;
    void refresh();
  }
}

$('form').addEventListener('input', () => {
  if (edit?.action === 'pin') $('error').hidden = true;
});
$('form').addEventListener('change', validate);
$('form').addEventListener('submit', async event => {
  event.preventDefault();
  if (busy || $('submit').disabled) return;
  const { action, team, revision } = edit;
  if (action === 'pin') {
    busy = true;
    $('submit').disabled = true;
    $('close').disabled = true;
    try {
      await unlock($('form').elements.pin.value);
      dialog.close();
      mode(true);
      if (team) showEditor('lineup', team);
    } catch (error) {
      $('form').elements.pin.select();
      $('error').textContent = error.message;
      $('error').hidden = false;
    } finally {
      busy = false;
      $('close').disabled = false;
      if (dialog.open) validate();
    }
    return;
  }
  if (action === 'lineup') {
    if (!validateLineup()) return;
    return send(action,{ team, players:selected() },revision);
  }
  if (action === 'bonus') {
    const choice = $('form').elements.bonus.value;
    if (!admin || !bonusPoints || !choice || choice === board.bonus?.team) return;
    return choice === 'remove' ? send('clear_bonus',{},revision) : send('bonus',{team:choice},revision);
  }
  if (action === 'clear') return send(action,{},revision);
  if (!validateScoreEditor(action)) return;
  const values = score();
  const operation = action === 'correct' ? action : validateResult(values, config) ? 'score' : 'finish';
  return send(operation,{ score:values },revision);
});
dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
dialog.addEventListener('close', () => {
  if (dialog.open) return;
  if (!admin) leave();
  $('fields').replaceChildren();
});
$('close').onclick = () => dialog.close();
$('organize').onclick = () => admin ? mode(false) : open('organize');
$('match').addEventListener('click', event => {
  const button = event.target.closest('button[data-action]');
  if (button) void open(button.dataset.action, button.dataset.team);
});
if (bonusButton) bonusButton.onclick = () => open('bonus');
$('retry').onclick = refresh;
document.addEventListener('visibilitychange', () => { if (!document.hidden) void refresh(); });
render();
void refresh();
setInterval(() => { if (!document.hidden) void refresh(); }, 6000);

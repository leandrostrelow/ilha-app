(function (root) {
  'use strict';
  const PAGE_SIZE = 6;
  const number = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 3 });
  const escape = value => String(value == null ? '' : value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));

  function dayKey(now) {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now || new Date());
    const get = type => parts.find(part => part.type === type).value;
    return get('year') + '-' + get('month') + '-' + get('day');
  }

  function formatVolume(value) {
    const ml = Number(value);
    if (!Number.isFinite(ml) || ml < 0) return '0 ml';
    return ml >= 1000 ? number.format(ml / 1000) + ' L' : number.format(ml) + ' ml';
  }

  function normalize(payload, today) {
    if (!payload || payload.enabled !== true || payload.day !== (today || dayKey())) return null;
    const entries = (Array.isArray(payload.entries) ? payload.entries : []).filter(entry => entry && Number.isFinite(Number(entry.total_ml)) && Number(entry.total_ml) > 0 && Number.isInteger(Number(entry.rank)) && Number(entry.rank) > 0).slice(0, 50).map(entry => ({
      rank: Number(entry.rank),
      display_name: String(entry.display_name || 'Cliente').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 60) || 'Cliente',
      total_ml: Number(entry.total_ml)
    }));
    return { enabled: true, day: payload.day, updated_at: payload.updated_at, duration_seconds: Math.min(300, Math.max(5, Number(payload.duration_seconds) || 20)), entries };
  }

  function pageCount(data) {
    return Math.max(1, Math.ceil(Math.max(0, data.entries.length - 3) / PAGE_SIZE));
  }

  function dateLabel(day) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day || '')) return '';
    return new Date(day + 'T12:00:00-03:00').toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: 'long' });
  }

  function row(entry, index, maximum) {
    const fill = Math.max(2, Math.min(100, entry.total_ml / maximum * 100));
    const medal = index < 3;
    const place = medal
      ? '<span class="beer-ranking-place beer-ranking-medal" role="img" aria-label="Posição ' + entry.rank + '"><svg viewBox="0 0 88 88" aria-hidden="true"><path class="beer-ranking-medal-ribbon" d="M29 52 22 82 40 74 44 84 49 63 56 82 66 78 59 51Z"/><circle class="beer-ranking-medal-disc" cx="44" cy="35" r="27"/><circle class="beer-ranking-medal-ring" cx="44" cy="35" r="22"/><path class="beer-ranking-medal-laurel" d="M17 29C8 43 14 60 29 66M71 29C80 43 74 60 59 66M13 39 7 34M13 48 6 44M17 57 9 55M23 63 16 64M75 39 81 34M75 48 82 44M71 57 79 55M65 63 72 64"/></svg><b>' + entry.rank + '<small>º</small></b></span>'
      : '<span class="beer-ranking-place" aria-label="Posição ' + entry.rank + '">' + entry.rank + '<small>º</small></span>';
    return '<li class="beer-ranking-entry' + (medal ? ' beer-ranking-medalist beer-ranking-medalist-' + Math.min(entry.rank, 3) : '') + '">' +
      place +
      '<div class="beer-ranking-person"><span class="beer-ranking-name" title="' + escape(entry.display_name) + '">' + escape(entry.display_name) + '</span>' +
      '<div class="beer-ranking-track" aria-hidden="true"><span class="beer-ranking-pour" style="width:' + fill.toFixed(2) + '%"><i></i><i></i><i></i></span></div></div>' +
      '<strong class="beer-ranking-volume">' + escape(formatVolume(entry.total_ml)) + '</strong></li>';
  }

  function render(data, page, state, options) {
    const entries = data ? data.entries : [];
    const pages = data ? pageCount(data) : 1;
    const currentPage = ((Number(page) || 0) % pages + pages) % pages;
    const maximum = Math.max(1, ...entries.map(entry => entry.total_ml));
    const day = data ? data.day : dayKey();
    const top = entries.slice(0, 3).map((entry, index) => row(entry, index, maximum)).join('');
    const rest = entries.slice(3 + currentPage * PAGE_SIZE, 3 + (currentPage + 1) * PAGE_SIZE).map((entry, index) => row(entry, index + 3, maximum)).join('');
    const states = {
      loading: ['Carregando o BEER SCORE', 'Consultando os lançamentos de hoje.'],
      unavailable: ['Reconectando…', 'O BEER SCORE volta assim que a conexão for restabelecida.'],
      disabled: ['BEER SCORE desativado', 'Ative em Cardápio TV no ADM Bar.'],
      empty: ['O dia está começando', 'Nenhuma cerveja lançada nas comandas hoje.']
    };
    const message = states[state] || states.empty;
    const time = data && data.updated_at && Number.isFinite(Date.parse(data.updated_at)) ? new Date(data.updated_at).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' }) : '';
    return '<div class="beer-ranking-atmosphere" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div>' +
      '<header class="beer-ranking-header"><div class="beer-ranking-brand"><img src="/assets/branding/ilha-bar-logo-light.png" alt="Ilha Bar" /><div class="beer-ranking-local">' + (root.IlhaTvWeather ? root.IlhaTvWeather.renderHeader(options && options.weather, options && options.now) : '<span>' + escape(dateLabel(day)) + '</span>') + '</div></div>' +
      '<p class="beer-ranking-eyebrow">HOJE NO ILHA</p><h1>BEER <em>SCORE</em></h1><div class="beer-ranking-heading-line"><span class="beer-ranking-live">' + (data ? 'Atualização ao vivo' : state === 'disabled' ? 'Pausado' : 'Conectando') + '</span></div></header>' +
      '<main class="beer-ranking-main">' + (entries.length ? '<div class="beer-ranking-section-label"><span>Os destaques do dia</span><span>VOLUME</span></div><ol class="beer-ranking-podium">' + top + '</ol>' +
      (rest ? '<div class="beer-ranking-section-label beer-ranking-rest-label"><span>Na sequência</span>' + (pages > 1 ? '<span>' + (currentPage + 1) + ' / ' + pages + '</span>' : '') + '</div><ol class="beer-ranking-list" start="4">' + rest + '</ol>' : '<div class="beer-ranking-small-day" aria-hidden="true"><span>ILHA</span><b>BAR</b></div>') :
      '<div class="beer-ranking-empty"><div class="beer-ranking-empty-podium" aria-hidden="true"><i></i><i></i><i></i></div><h2>' + message[0] + '</h2><p>' + message[1] + '</p></div>') + '</main>' +
      '<footer class="beer-ranking-footer"><div class="beer-ranking-footer-row"><span>Cervejas lançadas nas comandas.<br>A contagem recomeça à meia-noite.</span><div class="beer-ranking-footer-meta"><strong class="beer-ranking-updated">' + (time ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 7v5h-5M4 17v-5h5M6.1 6.1A8 8 0 0 1 20 12M4 12a8 8 0 0 0 13.9 5.9"/></svg><span>Atualizado <b>' + escape(time) + '</b></span>' : 'ILHA BAR') + '</strong>' + (options && options.controls ? '<button class="beer-ranking-fullscreen" type="button" data-beer-ranking-fullscreen aria-label="' + (options.fullscreen ? 'Sair da tela cheia' : 'Ativar tela cheia') + '" title="Tela cheia">⛶</button>' : '') + '</div></div><p class="beer-ranking-responsible"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 10 2-5h10l2 5M4 10h16v8H4ZM7 18v2m10-2v2M7 14h1m8 0h1M3 3l18 18"/></svg><span>Se for beber, não dirija.</span></p></footer>';
  }

  root.IlhaBeerRanking = Object.freeze({ dayKey, formatVolume, normalize, pageCount, render });
})(globalThis);

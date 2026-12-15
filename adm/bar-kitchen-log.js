/* Histórico local da impressora do caixa. Não grava nomes, pedidos completos ou observações. */
(() => {
  'use strict';

  const key = 'ilha-bar-cozinha-impressos-v1';
  let cache, saved = new Map(), memoryOnly = false;

  function history() {
    if (!memoryOnly) {
      try {
        const raw = localStorage.getItem(key);
        if (raw !== cache) {
          saved = new Map(JSON.parse(raw || '[]'));
          cache = raw;
        }
      } catch {
        memoryOnly = true;
      }
    }
    return saved;
  }

  // O número e a etapa da fila podem mudar sem alterar a via que a cozinha recebeu.
  function signature({ orderId, created, ticket }) {
    const text = JSON.stringify([orderId, created, ticket.command, ticket.location, ticket.name,
      ticket.delivery, ticket.product, ticket.quantity, ticket.notes]);
    let hash = 2166136261;
    for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
    return hash >>> 0;
  }

  function check(snapshot) {
    const record = history().get(snapshot.logId);
    if (!record || !Number.isFinite(record.at)) return null;
    return { at: record.at, amended: record.signature !== signature(snapshot) };
  }

  function mark(snapshot) {
    const records = history();
    records.delete(snapshot.logId);
    records.set(snapshot.logId, { signature: signature(snapshot), at: Date.now() });
    while (records.size > 2000) records.delete(records.keys().next().value);
    if (!memoryOnly) {
      try {
        cache = JSON.stringify([...records]);
        localStorage.setItem(key, cache);
      } catch {
        memoryOnly = true;
      }
    }
    return !memoryOnly;
  }

  // Não enfileirar outro clique de uma segunda aba enquanto o seletor USB está aberto.
  function run(action) {
    if (!window.navigator?.locks?.request) return action();
    return navigator.locks.request(key, { ifAvailable: true }, lock => {
      if (!lock) throw new Error('Já há um pedido sendo impresso em outra aba.');
      return action();
    });
  }

  window.BarKitchenLog = { key, check, mark, run };
})();

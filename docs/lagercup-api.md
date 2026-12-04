# Lager Cup: contrato e persistência

## Escalação por capitão — 04/12/2026

A página `/lagercup` usa a autenticação administrativa existente do Ilha. O público e a TV consultam somente a projeção pública. A organização continua na própria página, mas cada conta de capitão só pode salvar e consultar suas próprias escolhas privadas.

As duas janelas têm três rodadas de dois jogos. Na janela 1, a quadra 1 recebe A+A e a quadra 2 B+B. Na janela 2, ambas recebem A+B. A primeira rodada de cada janela é às cegas. Nas rodadas 2 e 3, a vencedora anterior de cada quadra envia primeiro uma dupla definitiva; a adversária consulta esse anúncio e envia a resposta. A resposta permanece oculta até a revelação. A rodada seguinte exige os dois jogos anteriores encerrados; a janela 2 exige os seis jogos da janela 1 encerrados.

Salvar rascunho não equivale a enviar. O envio exige duplas completas e trava as escolhas. `Revelar confrontos` exige os quatro envios da rodada (duas equipes × duas quadras), e publica os dois jogos na mesma transação. Não há prévia da escalação adversária na confirmação.

## Dados e autorização

- `private.lagercup_events`: estado completo e revisão crescente. Sem acesso direto de `anon` ou `authenticated`.
- `private.lagercup_captains`: vínculo de conta autenticada à equipe e edição, provisionado separadamente por operação administrativa revisada. Não aceitar equipe fornecida pelo navegador como autorização.
- `private.lagercup_audit`: histórico imutável com antes/depois; sem leitura direta dos clientes.
- `public.lagercup_public_snapshots`: somente projeção sanitizada, com RLS de leitura pública e sem escrita direta dos clientes.

As operações de organização exigem `auth.uid()` e `public.current_user_role() = 'admin'`, que verifica perfil ativo e acesso protegido. O vínculo de capitão não substitui essa verificação. Um administrador sem vínculo pode operar resultados e revelar uma rodada pronta, mas não pode escolher duplas nem ver rascunhos de outra conta. `user_metadata` não concede acesso.

A mesma filtragem é aplicada às leituras administrativas e às respostas de mutação. O capitão recebe suas próprias escolhas; do adversário recebe apenas duplas já reveladas ou o anúncio definitivo da vencedora nas rodadas seguintes. Os IDs dos atletas, nomes congelados das partidas, auditoria e seleção de equipe na interface não constituem caminhos alternativos para obter escolhas ocultas. O elenco completo é público; o sigilo protege a composição e a ordem das duplas.

## RPCs

```js
supabase.rpc('lagercup_public_state', { p_slug: 'lagercup-2026' });
supabase.rpc('lagercup_admin_state', { p_slug: 'lagercup-2026' });
supabase.rpc('lagercup_admin_action', {
  p_slug: 'lagercup-2026',
  p_action: 'submit_round_lineup',
  p_payload: {
    window: 1,
    round: 1,
    team_id: 'ressaca',
    pairs: [['r-a-1', 'r-a-2'], ['r-b-1', 'r-b-2']]
  },
  p_expected_revision: state.revision
});
```

O slug padrão é `lagercup-2026`. Toda escrita bloqueia a edição com `FOR UPDATE`, confere a revisão e grava estado, auditoria e projeção na mesma transação. Revisão antiga retorna `40001`; o cliente recarrega e pede conferência, sem reenviar a alteração automaticamente. Timeout de escrita também não provoca repetição automática.

Ações de escalação:

| Ação | Payload |
| --- | --- |
| `save_round_lineup` | `window` (1 ou 2), `round` (1–3), `team_id`, `pairs` com duas duplas em ordem de quadra; `court` (1 ou 2) nas rodadas seguintes |
| `submit_round_lineup` | Mesmo formato; envia e trava as duas duplas na rodada 1, ou a dupla da `court` nas rodadas 2/3 |
| `reveal_round` | `window`, `round`; exige todos os envios completos |
| `save_lineup` | Somente `window: 3`, `team_id`, `pairs` com uma dupla A+B, para rascunho do desempate |
| `submit_lineup` | Mesmo formato do desempate; envia e trava a escolha da própria equipe |
| `reveal_window` | Somente `window: 3`; exige os dois envios |

As ações antigas de escalação da janela inteira são rejeitadas para as janelas 1 e 2. A omissão de `window` também é rejeitada no fluxo por rodadas, evitando interpretar um cliente antigo como novo. Informar outra equipe no payload não muda a identidade do capitão.

Rascunhos aceitam posições `null`, mas rejeitam atleta de outra equipe, categoria incompatível, repetição dentro da rodada e reutilização na mesma janela. O envio valida a completude. Nas rodadas 2/3, o servidor verifica o vencedor da partida anterior da mesma quadra, impede resposta antes do anúncio e não aceita alteração do anúncio após envio. Uma nova janela permite reutilizar os atletas. O desempate permite repetir uma parceria A+B.

## Snapshot de escalação

A leitura administrativa inclui `captain_team_id`, ou `null` para organizador sem equipe. `windows[].lineups` usa seis posições cronológicas nas janelas regulares: duas por rodada. Dados adversários não autorizados são omitidos ou substituídos por posições vazias. O cliente nunca tenta reconstruir escalações ausentes a partir do elenco.

Cada janela regular inclui `rounds` com:

```json
{
  "number": 1,
  "revealed": false,
  "eligible": true,
  "can_reveal": false,
  "submitted": {"ressaca": [false, false], "cachaca": [false, false]},
  "first_teams": [null, null]
}
```

`first_teams` indica quem anuncia primeiro em cada quadra nas rodadas 2/3. `submitted` informa apenas a prontidão, sem revelar a escolha às cegas. A janela de desempate usa `submitted: {ressaca: false, cachaca: false}`. `revealed_rounds` mantém as rodadas já publicadas; `revealed` da janela passa a verdadeiro na primeira revelação.

Os jogos continuam com `id`, `number`, `window`, `category`, `court`, `sequence`, `scheduled_at`, `status`, `players`, `score`, `tiebreak`, `winner`, `points` e `names_snapshot`. Antes de revelar, os confrontos completos não são materializados para o público. Os IDs 1–6 pertencem à primeira janela e 7–12 à segunda; ímpares na quadra 1, pares na quadra 2. O desempate é 13 e fica em `decider`, fora dos 12 jogos regulares.

## Resultados e operação

Permanecem `save_event`, `save_team`, `save_player`, `schedule_match`, `start_match`, `save_score`, `finish_match` e `reopen_match`. A edição de horário continua disponível; as quadras regulares são fixas para preservar a ordem de escolha. O início exige confronto revelado, etapa liberada, quadra livre e jogadores sem outra partida ao vivo.

`save_score` não soma pontos à equipe. `finish_match` deriva o vencedor do resultado e recalcula os totais sem duplicidade. A primeira janela vale um ponto por vitória e a segunda três, totalizando 24. Todos os jogos são realizados mesmo com título antecipado. Em 12–12, o super tie-break define a campeã sem somar ao total regular.

O resultado regular vai de 8–0 a 8–6, ou 8–7 com tie-break válido e vencedor consistente. A decisão exige 10 pontos e diferença mínima de dois. `names_snapshot` preserva os nomes usados na partida. Mudanças de regras permanecem bloqueadas após o início.

Correções e reaberturas exigem motivo. Uma alteração de resultado anterior não pode invalidar a ordem de escalação de duplas posteriores já enviadas. A API rejeita essa operação em vez de apagar escolhas ou reinterpretar retrospectivamente quem deveria anunciar primeiro. Não existe liberação estratégica de duplas já enviadas.

A exceção de substituição por sorteio na segunda janela continua no regulamento para condução pela organização. Esta entrega não cria um sorteador automático nem autoriza livre repetição de atletas pela API.

## Sessões e sigilo no computador compartilhado

`Ver como público` mantém a conta conectada e remove os dados privados da tela. `Sair / trocar conta` limpa a sessão administrativa compartilhada, editor e escolhas em memória, e permite o login do outro capitão. Respostas assíncronas da conta anterior são descartadas por mudança de sessão. Rascunhos não são persistidos em localStorage.

## Entrega e testes

As migrations canônicas anteriores são `20261202145716_lagercup_live_competition.sql`, `20261202162634_lagercup_rounds_and_rules.sql` e `20261202172244_lagercup_organizer_unlock.sql`. A nova entrega é `20261204124003_lagercup_private_captain_rounds.sql`. Ela adapta o estado existente sem resetar nomes, placares ou histórico. O vínculo das duas contas é aplicado separadamente e não é semeado com dados pessoais no repositório.

O preflight de 04/12 comparou as 16 funções Lager Cup em produção com as definições locais anteriores: todos os corpos coincidem após normalização de espaços. Os timestamps remotos correspondentes são `20261202152305`, `20261202170109` e `20261202175332`. Aplicar somente a nova migration revisada, com registro no histórico; nunca usar `db push` para reenviar a cadeia histórica.

Testes usam apenas usuários e edições sintéticas em banco descartável, incluindo isolamento por capitão, leitura pública, troca de equipe adulterada, envio incompleto, revelação antecipada, ordem por vencedor, repetição de atleta, revisão concorrente, progressão das duas janelas e manutenção das regras de resultado. A CI executa as migrations e contratos em PostgreSQL real. A entrega do banco e a publicação Git/Vercel seguem `docs/publicacao.md`, com verificações separadas.

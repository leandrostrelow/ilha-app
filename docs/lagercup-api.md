# Lager Cup: contrato e persistência

A página `/lagercup` usa o mesmo Supabase e a mesma autenticação administrativa do Ilha. A organização edita na própria página; `/lagercup/admin` é somente um atalho para esse modo. O modo público/TV não precisa de login. A atualização pública pode consultar o snapshot a cada cinco segundos, mantendo o último estado quando a conexão falhar.

## Entrega do banco

Base: `supabase/migrations/20261202145716_lagercup_live_competition.sql` (aplicada remotamente como `20261202152305_lagercup_live_competition`). Revisão do regulamento: `supabase/migrations/20261202162634_lagercup_rounds_and_rules.sql`.

A migration cria uma edição `lagercup-2026` com 24 participantes, duas equipes, 12 jogos regulares sem escalação, placar 0–0 e data 05/12/2026. A revisão aprovada troca Nitz para o espaço da categoria A (`c-a-5`) e PP para o espaço da B (`c-b-3`). A atualização da edição existente exige revisão 1, nomes originais e nenhum jogo programado/iniciado; registra antes/depois na auditoria e incrementa a revisão. Se a edição mudou desde a conferência, aborta para revisão, sem sobrescrever dados. Reaplicar a revisão não reverte edições posteriores. O seed usa `ON CONFLICT DO NOTHING`: reaplicar a entrega não substitui nomes, configurações, escalações nem resultados existentes. Carregar a página não executa seed nem cria dados.

A entrega é isolada dos torneios anteriores, reservas, cobranças, Asaas e notificações. Aplicar o banco segue a entrega separada e a reconciliação do histórico de migrations descritas em `docs/publicacao.md`. Não aplicar `db push` em produção a partir de uma pasta com histórico não reconciliado. Não há dependência de chave privilegiada no navegador.

## Dados e autorização

- `private.lagercup_events`: estado oficial completo, revisão crescente e data da última alteração. Nenhum acesso direto para `anon`/`authenticated`.
- `private.lagercup_audit`: cada ação aceita registra ator, motivo, revisão e estados anterior/posterior. Não há acesso direto para usuários; o trigger bloqueia alterações/exclusões do histórico.
- `public.lagercup_public_snapshots`: somente projeção sanitizada, com RLS de leitura pública. Nenhuma escrita direta para `anon`/`authenticated`.

As funções administrativas exigem `auth.uid()` e `public.current_user_role() = 'admin'`. Esta é a verificação existente que usa perfil ativo e conta de acesso protegida. `user_metadata` não concede permissão. Os wrappers públicos usam `SECURITY INVOKER`; as duas funções internas de administração têm `SECURITY DEFINER`, `search_path` vazio, referências qualificadas e verificação explícita de administrador.

Os elencos são públicos. Uma janela não revelada **não contém a propriedade `lineups`** no snapshot público, e seus jogos não contêm jogadores escalados. Na janela 2, cada rodada é revelada separadamente: após a primeira revelação, os seis espaços de `lineups` aparecem, mas duplas de rodadas ainda não reveladas são sempre `[null,null]`. Os jogos dessas rodadas também continuam sem jogadores. Salvar o rascunho de apenas uma equipe nunca revela suas duplas. A revelação materializa as escolhas das duas equipes na mesma transação que publica o snapshot. O histórico completo fica privado; a leitura administrativa retorna apenas os últimos 50 metadados de auditoria.

## RPCs

```js
// Público ou usuário autenticado.
supabase.rpc('lagercup_public_state', { p_slug: 'lagercup-2026' });

// Somente administrador autenticado.
supabase.rpc('lagercup_admin_state', { p_slug: 'lagercup-2026' });

supabase.rpc('lagercup_admin_action', {
  p_slug: 'lagercup-2026',
  p_action: 'start_match',
  p_payload: { match_id: 1 },
  p_expected_revision: state.revision,
});
```

`p_slug` é opcional nas três RPCs e tem padrão `lagercup-2026`. A leitura pública retorna `null` para uma edição inexistente; as administrativas retornam erro. Toda ação aceita devolve o snapshot administrativo completo **já com a revisão nova**.

A escrita bloqueia a linha da edição (`FOR UPDATE`), confere a revisão recebida e altera estado, auditoria e projeção numa transação. Uma segunda edição usando uma revisão antiga falha com `40001`, inclusive se aguardou o lock da primeira. O cliente deve recarregar e pedir nova conferência; não deve reenviar automaticamente a alteração com uma revisão nova. Repetir uma confirmação com a revisão anterior também falha. Reconfirmar um resultado atual, com motivo, recalcula a partir dos jogos e não acrescenta pontos em duplicidade.

Erros principais:

| SQLSTATE | Significado |
| --- | --- |
| `42501` | Usuário não autorizado ou operação direta proibida |
| `40001` | Revisão desatualizada; atualizar e conferir antes de salvar |
| `22023` | Validação de escalação, estado, regra, quadra ou placar |
| `P0002` | Edição inexistente |

Campos de data/número malformados também podem retornar os erros de conversão do PostgreSQL. Exibir `error.message` como texto, nunca como HTML.

## Snapshot

```json
{
  "revision": 1,
  "updated_at": "2026-12-02T15:00:00+00:00",
  "event": {
    "slug": "lagercup-2026", "name": "Lager Cup", "edition": 2026,
    "start_date": "2026-12-05", "end_date": "2026-12-05",
    "location": "Ilha Tênis Colatina", "timezone": "America/Sao_Paulo",
    "court_count": 2, "super_set_games": 8, "no_ad": true,
    "tiebreak_at": 7, "tiebreak_target": 7, "started_at": null
  },
  "teams": [
    {"id":"ressaca","name":"Ressaca","color":"#C00058","crest":"/lagercup/assets/ressaca-logo.png"},
    {"id":"cachaca","name":"Cachaça","color":"#263FC5","crest":"/lagercup/assets/cachaca-logo.png"}
  ],
  "players": [
    {"id":"r-a-1","team_id":"ressaca","category":"A","name":"Evandro"}
  ],
  "windows": [
    {"number":1,"revealed":false,"revealed_at":null},
    {"number":2,"revealed":false,"revealed_at":null,"revealed_rounds":[]},
    {"number":3,"revealed":false,"revealed_at":null}
  ],
  "matches": [],
  "decider": {},
  "summary": {
    "totals":{"ressaca":0,"cachaca":0}, "completed":0,
    "champion":null, "phase":"waiting", "decider_required":false
  }
}
```

Exemplo abreviado: `players` tem 24 registros, `matches` tem 12 e `decider` sempre existe. Na leitura administrativa, cada janela tem `lineups: { ressaca: [...], cachaca: [...] }`. A janela 2 conserva seis pares privados por equipe, mas as ações editam somente os dois da rodada atual. `revealed_rounds` enumera as rodadas reveladas (1, 2, 3); `revealed` passa a `true` na primeira revelação, indicando que a janela começou. O público recebe somente as duplas reveladas, nunca as escolhas futuras.

Identificadores fixos dos jogadores: `r-a-1` a `r-a-6`, `r-b-1` a `r-b-6`, `c-a-1` a `c-a-6`, `c-b-1` a `c-b-6`. A ordem corresponde aos nomes do briefing. Nome editável não muda o identificador. Equipe e categoria de cada espaço são fixas para preservar seis A e seis B por equipe.

`summary.phase`: `waiting`, `window1`, `interval`, `window2`, `decider`, `finished`. `summary.completed` conta apenas os 12 jogos regulares. `champion` é `ressaca`, `cachaca` ou `null`; pode estar definido antes do encerramento de todos os jogos ao alcançar pelo menos 13 pontos.

Formato de um jogo:

```json
{
  "id":1, "number":1, "window":1, "category":"A+A",
  "court":1, "sequence":1, "scheduled_at":null,
  "status":"awaiting_lineup",
  "players":{"ressaca":[],"cachaca":[]},
  "score":{"ressaca":0,"cachaca":0},
  "tiebreak":null, "winner":null, "points":1,
  "names_snapshot":null
}
```

Estados: `awaiting_lineup`, `scheduled`, `live`, `finished`. Após o primeiro início, `started_at` permanece mesmo depois de uma reabertura. `names_snapshot` salva os nomes usados naquela partida, por equipe, e não muda quando um nome do elenco é corrigido. `finished_at` registra a confirmação mais recente; ao reabrir fica `null`.

Os jogos 1, 3, 5 são A+A na quadra 1; 2, 4, 6 são B+B na quadra 2. A sequência 1–3 agrupa os pares de quadras. Os jogos 7–12 são A+B, alternando quadras, sequências 4–6. Na primeira janela, a programação não obriga uma ordem cronológica de início. Na segunda, jogos 7–8 formam a rodada 1, 9–10 a rodada 2 e 11–12 a rodada 3. Cada rodada define uma dupla por quadra, que permanece fixa; só é possível avançar após os dois jogos de cada rodada anterior terminarem.

O desempate é `id = 13`, `window = 3`, `category = A+B`, `points = 0`, com `enabled` adicional. Seu `score` contém pontos de super tie-break, não games. Ele fica fora de `matches`; o total regular continua 12–12 após a decisão.

## Ações e payloads

Todas recebem a revisão atual. Campos não previstos não alteram outros dados. `reason` pode ter até mil caracteres.

| Ação | Payload |
| --- | --- |
| `save_event` | Campos opcionais: `name`, `edition`, `start_date`, `end_date`, `location`, `timezone`, `no_ad`, `tiebreak_at`, `tiebreak_target` |
| `save_team` | `team_id` e campos opcionais `name`, `color`, `crest` |
| `save_player` | `player_id`, `name`, `replace` opcional (boolean), `reason` quando for correção após participação |
| `save_lineup` | `window` (1 ou 3), `team_id`, `pairs`, `reason` para corrigir janela revelada |
| `reveal_window` | `window` (1 ou 3); `reason` para republicação |
| `save_round_lineup` | `round` (1, 2 ou 3), `team_id`, `pairs` com duas duplas A+B, na ordem quadra 1 e quadra 2 |
| `reveal_round` | `round` (1, 2 ou 3); revela as duas equipes simultaneamente |
| `schedule_match` | `match_id`, `court` (1 ou 2), `scheduled_at` (ISO com fuso ou `null`) |
| `start_match` | `match_id` |
| `save_score` | `match_id`, `score: {ressaca, cachaca}`, `tiebreak: null` ou `{ressaca, cachaca}` |
| `finish_match` | Mesmo payload de `save_score`; `reason` obrigatório para corrigir um jogo já encerrado |
| `reopen_match` | `match_id`, `reason` obrigatório |

Regras de configuração: Super Set de 8 e gatilho do tie-break em 7–7 fazem parte do formato. `no_ad` e a meta do tie-break (5 a 21, inicial 7) são editáveis somente antes do primeiro jogo. Datas usam `AAAA-MM-DD`, horários usam ISO com fuso e são exibidos no fuso do evento. A edição aceita 2026 a 2100. Alterar texto, local, data ou escudos não altera resultados.

`save_player` com `replace: true` só funciona se o espaço do participante nunca iniciou uma partida. A substituição mantém equipe, categoria e identificador do espaço; o nome anterior permanece na auditoria. Uma correção ortográfica depois da participação exige motivo e preserva os nomes gravados nas partidas.

`save_lineup` aceita `null` em posições ainda não preenchidas. Mesmo no rascunho, rejeita jogadores duplicados, de outra equipe ou de categoria incompatível. Janela 1: array com seis duplas, primeiras três A+A e últimas três B+B. Janela 3: uma dupla A+B. A janela 2 rejeita essas ações antigas; usa `save_round_lineup` e `reveal_round`.

```json
{
  "window": 1,
  "team_id": "ressaca",
  "pairs": [
    ["r-a-1","r-a-2"],["r-a-3","r-a-4"],["r-a-5","r-a-6"],
    ["r-b-1","r-b-2"],["r-b-3","r-b-4"],["r-b-5","r-b-6"]
  ]
}
```

Na revelação da janela 1, as duas equipes precisam estar completas: todos os 12 jogadores exatamente uma vez. A primeira dupla A enfrenta a primeira dupla A; primeira B enfrenta primeira B. Depois de revelada, uma escalação dessa janela só pode ser corrigida com motivo e antes de qualquer jogo da janela ter iniciado; a correção republica a janela inteira atomicamente.

Na janela 2, a rodada 1 só pode ser montada depois dos seis jogos da primeira janela estarem encerrados. Rodadas 2 e 3 exigem todos os jogos das rodadas anteriores encerrados. Exemplo de rascunho da primeira rodada:

```json
{"round":1,"team_id":"ressaca","pairs":[["r-a-1","r-b-1"],["r-a-2","r-b-2"]]}
```

`save_round_lineup` aceita espaços `null`, mas valida os seis pares da janela para impedir repetição de jogadores das rodadas anteriores, categoria incorreta, jogador de outra equipe ou duplicação dentro da rodada. `reveal_round` exige os dois pares completos das duas equipes. Após a revelação, não aceita mudanças nas duplas mesmo com motivo; a escolha fica fixa. A API antiga de janela inteira é rejeitada, e os confrontos A+B não podem mudar de quadra por `schedule_match`.

`start_match` exige confronto revelado e estado `scheduled`. Rejeita quadra ocupada ou qualquer jogador que já esteja em outra partida ao vivo. Mudar a quadra de uma partida ao vivo aplica a mesma validação. Na segunda janela, cada início exige sua rodada revelada e todos os jogos anteriores concluídos; reabrir um jogo anterior pausa os próximos inícios e novas revelações até sua confirmação. Isso preserva as escalações e resultados de rodadas posteriores, sem apagá-los.

`save_score` não atribui pontos de equipe. `finish_match` valida o encerramento e deriva o vencedor, ignorando qualquer tentativa de enviar vencedor/pontos/totais manualmente. Resultado regular: 8–0 até 8–6, ou 8–7 com tie-break válido, meta configurada, diferença de dois e mesmo vencedor. Exemplo: 8–7, tie-break 9–7. Em 7–7, o tie-break parcial pode ser atualizado sem encerrar.

Após 12 jogos e total 12–12, libera janela 3. Cada equipe escolhe uma dupla A+B, revelada simultaneamente. O encerramento exige pelo menos 10 pontos e diferença de dois; acima de 10, o placar final termina com diferença exatamente dois (ex.: 12–10). O resultado não soma pontos ao total regular.

`reopen_match` retira vencedor e pontos derivados, mantém o placar anterior para conferência e coloca o jogo em `scheduled`. É preciso iniciá-lo novamente para atualizar seu resultado. Corrigir/reabrir um jogo regular recalcula título e desempate. Se o empate deixa de ser válido, a decisão e suas escalações saem do estado atual, mas o estado integral anterior permanece na auditoria. Caso o empate volte, uma nova decisão precisa ser escolhida e confirmada.

## Verificações

`test/supabase/lagercup.test.sql` usa uma edição e contas sintéticas dentro de transação com rollback. Testa composição, identificação e seed, leitura anônima, bloqueio de não administradores mesmo com metadados falsos, rascunhos das três janelas, revelação parcial segura por rodada, bloqueio do fluxo antigo, participação única entre rodadas, avanço somente após os dois jogos, reabertura de rodada anterior, revisão desatualizada, categorias, duplicados, conflito de quadra e jogador, regras congeladas, histórico de nomes, tie-break, cenário 0–6 + quatro vitórias de três pontos = 12–12, decisão, correção, reabertura, título antecipado e realização dos jogos restantes, persistência, auditoria e ausência de duplicidade.

O mesmo bloco SQL foi executado num PostgreSQL descartável PGlite, com fixtures locais de autenticação. A validação completa das migrations e do pgTAP do projeto deve rodar no PostgreSQL/Supabase de CI. Nenhum desses testes deve apontar para produção ou para dados reais.

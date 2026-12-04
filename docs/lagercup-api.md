# Lager Cup: contrato e persistência

## Escalação compartilhada e fechada — 04/12/2026

A organização opera na própria página `/lagercup`, com **Escalar Ressaca**, **Escalar Cachaça** e **Editar jogo** em cada partida. O editor reúne escolha das duplas, início e placar no mesmo painel. A mesma sessão administrativa pode enviar as duas equipes. O público pode iniciar esse fluxo pela interface, mas precisa autenticar-se como administrador e liberar o modo organização antes de qualquer escrita. O modo TV não apresenta controles de edição.

O acesso exige `auth.uid()` e `public.current_user_role() = 'admin'`, com perfil ativo e acesso protegido. A equipe escolhida é o destino da operação, não a identidade autenticada do capitão. Os vínculos antigos em `private.lagercup_captains` ficam preservados, mas não concedem leitura das escolhas fechadas nem são necessários para enviar por esta interface.

As duas janelas têm três rodadas de dois jogos. Na janela 1, quadra 1 recebe A+A e quadra 2 B+B; na janela 2, ambas recebem A+B. Somente a primeira rodada de cada janela é às cegas. Cada equipe envia suas duas duplas completas em uma operação. Depois do envio, nenhuma conta recebe os nomes fechados, nem mesmo a que enviou. Não existe rascunho compartilhado persistente que possa ser reaberto pela outra equipe.

Nas rodadas 2 e 3, cada quadra avança separadamente assim que seu jogo anterior é encerrado por `finish_match`. A vencedora anuncia primeiro sua dupla definitiva; a adversária consulta esse anúncio e salva sua dupla. Esse segundo envio publica automaticamente o confronto na mesma transação, sem um botão adicional de revelação. A quadra mais rápida pode chegar à terceira rodada enquanto a outra ainda disputa a primeira. Salvar um placar parcial não libera a próxima escalação. A abertura da janela 2 continua exigindo os seis jogos da primeira encerrados.

Na primeira rodada, **Revelar confrontos** exige as quatro confirmações (duas equipes × duas quadras), e publica os dois jogos na mesma transação. Não há prévia das escolhas cegas na confirmação. Atletas usados na janela, retirados ou reservados em outro confronto não aparecem como opções de escolha normal. A exceção auditada é o sorteio por lesão/desfalque.

## Persistência e projeções

- `private.lagercup_events`: estado completo e revisão crescente, sem acesso direto dos clientes.
- `private.lagercup_audit`: antes/depois imutáveis, sem leitura direta dos clientes.
- `public.lagercup_public_snapshots`: projeção sanitizada, leitura pública com RLS e sem escrita direta dos clientes.
- `private.lagercup_captains`: vínculos históricos, sem controlar o novo fluxo compartilhado.

Leituras administrativas e respostas de mutação usam a mesma projeção neutra de escalações. Elas acrescentam somente metadados administrativos autorizados. Escolhas fechadas, sorteados para vagas ainda ocultas e auditoria capaz de reconstruir essas escolhas não são enviados ao navegador. O elenco é público; o sigilo protege a composição e a ordem das duplas.

## RPCs

Continuam `lagercup_public_state`, `lagercup_admin_state` e `lagercup_admin_action`, com `p_slug: 'lagercup-2026'`. A ação administrativa recebe `p_action`, `p_payload` e `p_expected_revision`.

Toda escrita bloqueia a edição com `FOR UPDATE`, confere a revisão e grava estado, auditoria e projeção na mesma transação. Revisão antiga retorna `40001`; a interface pede atualização e conferência sem reenviar automaticamente. Timeout de escrita também não provoca repetição automática.

| Ação | Payload e efeito |
| --- | --- |
| `submit_shared_round_lineup` | `window` 1/2, `round` 1–3, `team_id`, `pairs` com duas duplas na ordem das quadras. Na rodada 1 envia ambas; nas demais exige `court` 1/2, confirma somente aquela quadra e publica automaticamente o confronto após o segundo envio. |
| `reveal_round` | `window`, `round: 1`; exige as duas equipes completas e revela conjuntamente os dois jogos às cegas. |
| `reveal_court` | Compatibilidade para confrontos confirmados antes desta entrega: `window`, `round` 2/3, `court` 1/2. Novos confrontos são publicados no segundo envio. |
| `submit_shared_lineup` | `window: 3`, `team_id`, `pairs` com uma dupla A+B; confirma a escolha fechada para o desempate. |
| `reveal_window` | `window: 3`; revela o desempate somente após as duas equipes enviarem. |
| `draw_substitute` | `match_id`, `player_id`, `reason`; sorteia e efetiva a substituição excepcional no jogo revelado, agendado ou ao vivo. |
| `reset_test_matches` | `reason` obrigatório, `confirmation: 'RESET TESTES LAGER CUP'` e revisão atual. Reinicia as partidas de teste com auditoria; exige a mesma autorização administrativa. Não é executado pela migration nem exposto como botão público. |

O envio valida equipe, categoria, completude e disponibilidade. Duplas confirmadas não podem ser trocadas por estratégia. A ordem por vencedor é validada no servidor. Uma nova janela permite nova participação normal; o desempate permite repetir uma parceria A+B. As ações antigas de salvar rascunho e enviar por capitão são rejeitadas; não há consulta legada que reabra escolhas privadas.

## Sorteio por lesão ou desistência

O organizador escolhe **o atleta que sai**, informa o motivo e confirma o sorteio. Não escolhe manualmente quem entra. O servidor sorteia alguém da mesma equipe e categoria, excluindo o retirado, seu parceiro, atletas indisponíveis, participantes de qualquer partida ao vivo e atletas reservados em outros confrontos futuros. Quem já jogou pode participar desse sorteio excepcional.

O sorteio e a troca são uma única transação: não há prévia nem botão para refazer um resultado indesejado. O placar é mantido. O histórico registra quem saiu, quem entrou, motivo, autor, horário e candidatos elegíveis. Participações anteriores não são apagadas. O retirado fica indisponível para novas escolhas e sorteios. Jogos encerrados não aceitam essa operação.

Se as participações extras e retiradas causarem falta de atletas para completar uma rodada futura, o formulário pode enviar `__draw__` no lugar de um atleta, acompanhado de `draw_reason`. O servidor comprova o déficit por equipe/categoria, limita a quantidade de exceções e sorteia ao confirmar a escalação. Isso não libera repetição manual nem sorteio estratégico quando há atletas suficientes. O resultado de uma vaga fechada continua oculto até a revelação ou o anúncio permitido da vencedora.

## Snapshot e partidas

`lineup_mode: 'shared_sealed'` identifica o fluxo. As seis posições de `windows[].lineups` são cronológicas, duas por rodada. Posições fechadas são substituídas por valores vazios para todos. `submitted` indica prontidão sem nomes. `lineup_shortage` apresenta somente contagens de déficit por equipe/categoria.

Cada janela regular inclui três entradas em `rounds`, com `number`, `blind`, `eligible`, `revealed`, `can_reveal`, `submitted: {ressaca: [false,false], cachaca: [false,false]}` e `first_teams: [null,null]`. Os campos `eligible_courts`, `revealed_courts` e `can_reveal_courts` são pares de booleanos na ordem quadra 1, quadra 2; os campos agregados só são verdadeiros quando ambas atendem à condição. Nas rodadas seguintes, `first_teams` identifica o vencedor anterior de cada quadra. O estado privado mantém seis posições em `windows[].revealed_courts`; `revealed_rounds` inclui uma rodada somente quando ambos os confrontos foram revelados.

Os jogos mantêm `id`, `number`, `window`, `category`, `court`, `sequence`, `scheduled_at`, `status`, `players`, `score`, `tiebreak`, `winner`, `points` e `names_snapshot`. Os IDs 1–6 pertencem à primeira janela e 7–12 à segunda; ímpares na quadra 1, pares na quadra 2. O desempate é 13 e fica em `decider`.

## Resultados e sessões

Permanecem as ações de evento, equipes, jogadores, horário, início e resultados. As quadras regulares são fixas. Iniciar exige confronto revelado, etapa liberada, quadra livre e atletas sem outra partida ao vivo. Alterar ou reabrir um resultado anterior é bloqueado se houver escolhas dependentes em jogos posteriores daquela quadra, em outra janela ou no desempate. Escolhas independentes da outra quadra não bloqueiam a correção.

`save_score` não pontua a classificação; `finish_match` deriva o vencedor e recalcula os totais. Primeira janela vale um ponto por vitória, segunda vale três: 24 no total. Todos os jogos são realizados mesmo com título antecipado. Em 12–12, o super tie-break define a campeã sem acrescentar pontos regulares.

`Ver como público` remove o formulário e os dados administrativos. `Sair / trocar conta` limpa a sessão compartilhada e escolhas locais. Respostas atrasadas de outra sessão são descartadas. Rascunhos não são persistidos em localStorage. Trocar de conta não é necessário para escalar a outra equipe.

## Reinício autorizado de testes

`reset_test_matches` limpa escalações, confirmações, revelações, placares, resultados, participações, substituições de teste e indisponibilidades decorrentes dessas substituições. Mantém identificadores e cadastro dos atletas, equipes, logos, categorias, data e configuração do evento. Recalcula o placar para zero e disponibiliza novamente a abertura às cegas. A revisão continua crescente e a auditoria guarda os estados anterior e posterior; nenhum histórico é apagado. A operação é explícita, protegida por revisão e motivo, e não deve ser usada como teste em produção.

## Entrega e reconciliação

A base desta entrega é `1fb6cb00eae3ef7dab4cffbff02b95ae9e7b695a`, versão `2026-12-04.0402`. A migration local anterior `20261204135206_lagercup_per_court_progression.sql` está registrada em produção como `20261204140359_lagercup_per_court_progression`.

O preflight encontrou revisão 12, modo `shared_sealed`, um jogo de teste encerrado, um escalado e dez aguardando escalação. Os 31 corpos de funções Lager Cup em produção coincidem com a base integrada após normalizar espaços. A nova migration é `20261204141110_lagercup_match_editor_and_test_reset.sql`. A migration preserva o estado; o reinício solicitado pela organização é uma operação separada, executada uma única vez após a implantação aprovada.

Aplicar somente a nova migration desta entrega após revisão e CI; não reenviar a cadeia histórica com `db push`. Banco e site têm implantações e verificações separadas. Todos os testes de escrita usam edições e contas sintéticas em banco descartável. Não há mudanças em pagamentos, Asaas, notificações ou Edge Functions.

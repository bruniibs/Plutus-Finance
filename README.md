# Plutus — finanças pessoais

Gerenciador financeiro pessoal inspirado no Mobills, com identidade própria.
Princípio: abrir o app e entender a situação financeira em poucos segundos — sem confundir
dinheiro **disponível**, **comprometido** e **previsto**.

## Rodar

```bash
npm install
npm run dev        # http://localhost:5173 — front com recarregamento automático + API
npm test           # testes das regras financeiras e da API
npm run typecheck  # checagem de tipos
npm run build      # gera dist/index.html (arquivo único)
npm start          # produção: node dist/server.mjs em http://localhost:3000 (rode o build antes)
```

Requer Node 22. O banco é SQLite via libSQL: localmente um arquivo, publicado um banco Turso na nuvem.

Variáveis de ambiente do servidor: `PORT`, `HOST` (padrão `127.0.0.1`), `PLUTUS_DB` (padrão `data/plutus.db`, ou a URL `libsql://…` do Turso), `PLUTUS_DB_TOKEN` (token do Turso),
`PLUTUS_SECURE_COOKIES=1` (ligue ao publicar atrás de HTTPS), `PLUTUS_TRUST_PROXY=1` (só atrás de proxy reverso) e
`PLUTUS_INVITE_CODE` (se definido, criar conta exige esse código — use ao publicar, senão qualquer pessoa pode se cadastrar).

## Publicar de graça (Render + Turso)

- **Render** (plano grátis) roda o site e a API. Ele não tem disco: arquivos somem a cada reinício.
- **Turso** (plano grátis) guarda o banco: é SQLite na nuvem, o mesmo formato usado localmente.

Limitação do grátis: sem acessos por ~15 minutos o Render "dorme"; o próximo acesso leva 30–60 s para acordar.
Os dados não se perdem.

**1. Banco no Turso**
1. Crie uma conta em [turso.tech](https://turso.tech) (dá para entrar com o GitHub).
2. Crie um banco (ex.: `plutus`), na região mais próxima do Brasil disponível.
3. Copie a **URL** do banco (`libsql://plutus-….turso.io`) e gere um **token** (Create Token). Guarde os dois.

**2. Site no Render**
1. Envie o código para o GitHub (`git push`).
2. Em [render.com](https://render.com), entre com o GitHub → **New → Blueprint** → escolha o repositório `Plutus-Finance`.
   O Render lê o `render.yaml` e cria o serviço `plutus` no plano grátis.
3. Ele pede as variáveis marcadas como secretas:
   - `PLUTUS_DB` = a URL do Turso
   - `PLUTUS_DB_TOKEN` = o token do Turso
   - `PLUTUS_INVITE_CODE` = um código só seu (sem ele, qualquer pessoa pode criar conta no seu site)
4. Ao terminar, o link fica no topo da página do serviço: `https://plutus-xxxx.onrender.com`.
5. Abra, clique em "Criar conta" e use o código de convite.

Cada `git push` no branch configurado publica sozinho (os testes rodam antes; se falharem, nada é publicado).
Backup: Configurações → Seus dados → Baixar backup.

Também há um `Dockerfile` para quem preferir outro serviço com Docker.

## Bot do Telegram (lançar por mensagem, foto ou áudio)

Mande para o bot "32,90 mercado no nubank", a foto da nota fiscal ou um áudio. A IA (Gemini) monta o lançamento
usando as suas contas, cartões e categorias, e ele cai na **Caixa de entrada** do app. Nada entra nos saldos até
você tocar em **Adicionar** (ou **Revisar** para corrigir). Errou? Mande `/desfazer` no chat.

**1. Criar o bot (2 min)**
1. No Telegram, abra o **@BotFather** → `/newbot` → escolha um nome e um usuário terminado em `bot`.
2. Ele devolve um **token** (`123456:ABC…`). Guarde: quem tem o token controla o bot.

**2. Chave do Gemini**
1. Em [aistudio.google.com](https://aistudio.google.com) → **Get API key** → crie uma chave.
2. Atenção: no plano grátis o Google pode usar o conteúdo enviado (fotos de notas, áudios) para melhorar os modelos.

**3. Ligar no servidor**
- No Render: preencha `TELEGRAM_BOT_TOKEN` e `GEMINI_API_KEY` nas variáveis do serviço. O webhook é registrado
  sozinho no endereço do Render a cada início.
- Local (`npm run dev`): `TELEGRAM_BOT_TOKEN=… GEMINI_API_KEY=… npm run dev`. Sem endereço público, o servidor
  busca as mensagens sozinho. Use **outro bot** para testar localmente — ligar o modo local desliga o webhook do bot.
- Opcionais: `GEMINI_MODEL` (padrão `gemini-3.8-flash`), `PLUTUS_PUBLIC_URL` (fora do Render), `PLUTUS_TZ`.

**4. Vincular sua conta**: no app, Configurações → Telegram → **Vincular Telegram** → Abrir no Telegram → Iniciar.

Segurança: só chats vinculados por um código de uso único (10 min) são aceitos; o webhook confere o segredo
que o Telegram envia; mensagens repetidas pelo Telegram são processadas uma vez; limite de 40 mensagens/hora por chat.
No plano grátis do Render, a primeira mensagem depois de ~15 min parado pode demorar até 1 minuto (o servidor acorda).

## O que tem nesta versão (v0.24)

- **Regras automáticas** (v0.24, menu Regras): “quando a descrição tiver X (saída/entrada, nessa conta, nessa faixa de valor) → categoria, novo nome, tags, transferência com uma conta ou ignorar”. Valem na importação de extratos (com “criar regra” em cada linha da revisão), no bot do Telegram e ao digitar um lançamento novo; dá para aplicar nos lançamentos que já existem — por exemplo, transformar os Pix para você mesma em transferências. A primeira regra da lista que combina é a que vale.
- **Assinaturas detectadas** (v0.25, em Recorrências): o app acha gastos que se repetem com o mesmo valor todo mês (ou todo ano) e ainda não são recorrência — Netflix, Spotify, academia — mostrando quanto custam por ano. “Adicionar” transforma em assinatura ou conta fixa a partir da próxima cobrança (as antigas passam a contar como dela); “Não é” descarta. Quando uma recorrência é cobrada mais cara, aparece o aviso “Ficou mais caro” com “Atualizar valor”, e o bot manda o aviso na manhã seguinte.
- **Busca e filtros** (v0.26, em Lançamentos): período por mês, atalhos (últimos 30 dias, 3 ou 12 meses, este ano, ano passado), datas escolhidas ou tudo; várias contas/cartões, várias categorias (a mãe inclui as filhas, e dá para filtrar “Sem categoria”) e várias tags ao mesmo tempo; busca sem acento por descrição, observação, valor (“45,90”), categoria ou #tag. Mostra o total do que foi filtrado e “Onde foram as despesas”. Filtros podem ser salvos como atalhos (ficam na conta) e o filtro continua ao sair e voltar da tela. No celular, os filtros ficam atrás do botão “Filtros”.
- **Cartões com a fatura em destaque e “Ajustar fatura”** (v0.27): faixa na cor do cartão com abas dos meses (valor de cada fatura, ✓ nas pagas), valor grande, situação, datas de fechamento e vencimento e os botões Pagar fatura / Ajustar fatura / Nova compra; lista da fatura por dia, limite, resumo (compras, estornos, ajuste, pago) e gastos por categoria. “Ajustar fatura” acerta o total para o valor informado com um lançamento de ajuste (a mais ou a menos); ajustar de novo substitui o anterior. Por padrão o ajuste só acerta o valor e ocupa o limite, sem entrar nos gastos (bom para começar do zero); dá para escolher contar como gasto numa categoria.

- **Planejamento do mês** (v0.23, em Orçamentos): assistente em 3 passos — quanto deve entrar (pelas receitas previstas) e quanto guardar (10%, 20% ou o que as metas pedem); o que já está comprometido (contas fixas, parcelas no cartão, outras contas a pagar) e quanto fica livre para o dia a dia; limite sugerido por categoria pela média dos últimos 3 meses, com o total comparado ao que dá para gastar. O plano fica num quadro com o que já entrou e o que já foi guardado. Convite no começo de cada mês.

- **Logo do banco** (v0.22): contas e cartões podem mostrar um selo com as iniciais e as cores do banco (Nubank, BB, Itaú, Bradesco, Santander, Caixa, Inter, C6 e outros — sugerido pelo nome da instituição) ou uma imagem enviada por você (recortada e reduzida para poucos KB). Os selos são desenhados pelo app; os logotipos oficiais não vêm junto por serem marcas registradas.

- **Lembretes no Telegram** (v0.21): todo dia de manhã o bot avisa das contas que vencem hoje e amanhã, contas atrasadas, fatura fechando ou vencendo e orçamento passando de 80% ou estourando (cada nível avisa uma vez). Às segundas manda o resumo da semana (quanto saiu, onde mais gastou, orçamentos, saldo previsto no fim do mês, investimentos sem atualizar). /hoje e /resumo mostram na hora. Liga/desliga em Configurações → Telegram. Veja "Lembretes diários" abaixo para configurar o agendador (grátis).

- **Aviso de versão nova mais confiável** (v0.20.1): se a verificação falhava enquanto o servidor gratuito acordava, o app não perguntava de novo — no computador, com o app sempre aberto, o aviso podia nunca aparecer. Agora ele tenta de novo sozinho em alguns segundos e confere a cada 30 min. Botão "Procurar atualização" em Configurações.

- **Zerar movimentações** (v0.20, Configurações → Zona de cuidado): apaga todos os lançamentos e mantém contas, cartões, categorias, orçamentos, recorrências (recomeçam de hoje), metas e investimentos (com o valor de hoje) e dívidas (um ajuste guarda o saldo devedor de hoje). Você escolhe o saldo das contas depois: o do cadastro, o de hoje ou zero. Pede para digitar ZERAR e dá para desfazer logo em seguida.

- **Importação do Banco do Brasil corrigida** (v0.19.1): valores com sinal duplicado ("--12,00") eram descartados, então só as entradas entravam. Arquivos que juntam conta e cartão (coluna "Origem") agora separam: cada importação leva só o que é do destino escolhido. Pagamento de fatura acha o cartão pago por aquela conta. Coluna "Quantidade de Parcelas" com o valor total da compra vira compra parcelada (centavos extras na 1ª parcela). Aviso em destaque quando muitas linhas ficariam de fora ou quando só há entradas.

- **Comprovantes** (v0.19): anexe a foto da nota/recibo (ou tire na hora pelo celular) ou um PDF ao lançamento. Fotos são reduzidas no aparelho (1600 px, JPEG) antes de subir. Foto ou PDF mandado ao bot do Telegram já vira comprovante do item. Os arquivos ficam numa tabela própria no servidor (não pesam no salvamento), só o dono abre, o tipo é conferido pelos bytes, limite de 5 MB por arquivo e 250 MB por conta; os que nenhum lançamento usa somem após 7 dias.

- **Atualizar investimentos pelo bot** (v0.18): mande "o CDB tá em 2.150" ou o print do app da corretora. O bot reconhece quais investimentos são, mostra o valor de antes e o novo e grava só quando você toca em **Atualizar** (botões no próprio Telegram; o pedido expira em 48 h). O app aberto pega a mudança quando você volta para ele.

- **Investimentos** (v0.17): CDB, Tesouro, ações, FIIs, fundos, cripto, previdência. Você registra aplicações, resgates e, de tempos em tempos, quanto vale ("hoje vale X"); o Plutus mostra valor atual, total aplicado, rendimento (R$ e %), gráfico do valor e a divisão da carteira por tipo, e avisa quando o valor está há mais de 45 dias sem atualizar. Aplicar a partir de uma conta tira o dinheiro dela sem contar como despesa; o valor dos investimentos entra no patrimônio. Widget no painel.

- **Esqueci minha senha** (v0.16): na tela de login, o Plutus manda um código de 8 letras/números pelo Telegram vinculado (vale 15 min, uso único, só o hash fica guardado). Com ele você cria uma senha nova, entra na hora e os outros aparelhos são desconectados. Tentativas erradas são limitadas; a resposta não revela quais e-mails têm conta. Sem o bot configurado, o link não aparece.

- **Bot mais resistente** (v0.15): quando o Gemini está sobrecarregado (erro 503), o bot espera e tenta de novo e depois usa um modelo reserva (`GEMINI_FALLBACK_MODEL`, padrão `gemini-3.5-flash-lite`). Se tudo falhar, avisa que a IA do Google está sobrecarregada.

- **Divisão pelo Telegram e nas recorrências** (v0.15): mande "mercado 250, sendo 30 de besteira e 25 de higiene" (ou a foto do cupom) e o bot já monta o lançamento dividido — na foto, ele soma os itens de cada outra categoria (partes a partir de R$ 5). Recorrências também podem ser divididas, e cada cobrança sai dividida igual.

- **Dividir em categorias** (v0.14): uma compra (ex.: mercado com besteira e higiene junto) continua sendo um lançamento só, mas cada parte conta na sua categoria em orçamentos, relatórios e gráficos. A categoria principal fica com o que sobrar. Funciona em conta e no cartão (parcelas e estornos na mesma proporção).

- **Bot do Telegram** (v0.13): texto, foto de nota/comprovante ou áudio viram lançamentos na Caixa de entrada para conferir (veja acima).

- **Dívidas** (v0.12): empréstimos, financiamentos, parcelamento de fatura, cheque especial, dívidas com pessoas e acordos.
  Saldo devedor estimado com juros mensais e ajustável pelo valor do credor; parcela vira recorrência (entra no calendário,
  fluxo de caixa e contas a pagar) e pagá-la abate o saldo; pagamentos avulsos/amortizações viram despesas reais (categoria Dívidas);
  previsão de quitação e juros até lá, alerta quando a parcela não cobre os juros, gráfico do saldo caindo;
  plano para quitar várias dívidas comparando avalanche (juros mais altos primeiro) e bola de neve (menor dívida primeiro).

- **Tema Toasts** (v0.11): café da manhã no piquenique — toalha xadrez azul com migalhas, barra lateral com renda e
  pesponto, saldo numa fatia de pão com manteiga, botões torradinhos e cor de manteiga, cartões estilo ficha de receita,
  janelas com borda xadrez, logo num prato e títulos na fonte Caprasimo. Versões clara e escura. Fica em
  `src/skins/toasts.css` (temas com visual próprio usam `skin` em `src/ui/themes.ts`).

- **Temas** (v0.10): sete temas de cor — Clássico, Grafite, Areia, Floresta, Oceano, Rosé e Meia-noite (preto puro para OLED) —
  cada um com versão clara e escura e cor de destaque combinando (que pode ser trocada). Escolha com pré-visualização em
  Configurações → Aparência. Verde/vermelho/amarelo mantêm o mesmo significado em todos. Contraste conferido (WCAG).
  O visual escolhido também vale nas telas de login e carregamento deste aparelho. Temas ficam em `src/ui/themes.ts`.

- **App instalável (PWA)** (v0.9): instala na tela inicial do celular (Android pelo Chrome; iPhone pelo Safari →
  Compartilhar → Adicionar à Tela de Início) e no computador (Chrome/Edge), com ícone e tela cheia. A tela do app fica
  guardada no aparelho e abre na hora; enquanto o servidor gratuito acorda aparece "Acordando o servidor…".
  Sem internet, o app abre e avisa. Dados financeiros nunca ficam no cache — só na conta, no servidor.
  Versões novas são baixadas em segundo plano e valem na próxima abertura. Botão "Instalar o app" no menu e em Configurações.

- **Contas de usuário e servidor** (v0.8): cadastro e login por e-mail e senha; dados guardados no servidor (SQLite),
  isolados por usuário e acessíveis de qualquer aparelho; salvamento automático com indicador (salvo / salvando / sem conexão);
  proteção contra gravação concorrente (duas abas ou aparelhos: a versão mais recente vence e o app avisa); ao voltar para a aba,
  busca o que mudou em outro lugar; trocar senha (encerra as outras sessões), sair e excluir a conta;
  na primeira entrada, oferece trazer os dados que estavam salvos só no navegador (versão anterior).

- **Visão geral**: disponível agora, faixa do dinheiro (disponível / comprometido / previsto em 30 dias),
  "livre para gastar", observações automáticas e widgets reorganizáveis e ocultáveis.
- **Lançamentos**: receita, despesa e transferência; pago/pendente (atrasado é calculado);
  busca, filtros (tipo, situação, conta/cartão, categoria, valor, #tag), editar, duplicar, excluir com desfazer, CSV.
- **Contas**: saldo atual, histórico, contas fora do total (reserva/investimentos), arquivar.
- **Cartões**: fechamento/vencimento, faturas (aberta, fechada, paga, atrasada, futura), parcelamento
  automático, escolha da fatura da 1ª parcela, estorno, antecipação, cancelamento, pagamento total/parcial,
  limite disponível sempre recalculado.
- **Fluxo de caixa**: saldo projetado dia a dia (30 dias a 6 meses), menor saldo, quanto reservar para faturas,
  agrupamento por dia/semana/mês.
- **Recorrências e assinaturas** (v0.2): semanal a anual ou personalizada, em conta ou no cartão,
  pausar/reativar, data final, opção "Repetir" no próprio lançamento, total mensal/anual de assinaturas.
  Cobranças do mês viram lançamentos pendentes; as seguintes entram na projeção.
- **Orçamentos** (v0.3): limite por categoria e mês (subcategorias contam na mãe), estados dentro/atenção/atingido/ultrapassado,
  gasto x previsto, marcador de ritmo do mês, gráfico de ritmo, sugestão pela média de 3 meses, repetir nos próximos meses,
  copiar do mês anterior, gastos sem orçamento.
- **Calendário financeiro** (v0.4): mês (com intensidade de saídas por dia e total por semana, destacando semanas pesadas),
  semana e dia; receitas, despesas, faturas, compras no cartão, recorrências previstas e atrasados; saldo previsto no fim de cada dia;
  filtros por tipo; ações direto do dia (Paguei/Recebi, Pagar fatura, lançar algo naquela data).
- **Metas** (v0.5): valor alvo, prazo, conta opcional, ícone/cor/imagem; aportes e retiradas (com transferência real
  entre contas quando a meta tem conta própria), progresso, ritmo dos últimos 90 dias, quanto guardar por mês, previsão de conclusão,
  histórico com gráfico, arquivar.
- **Relatórios** (v0.6): períodos prontos e personalizados; receitas × despesas; categorias com subcategorias e
  comparação com o período anterior; evolução mensal; comparar dois meses; gastos por conta e por cartão; recorrentes;
  parcelas em andamento; comprometimento dos próximos 12 meses; evolução do patrimônio; respostas rápidas (onde gasto mais,
  o que aumentou, onde economizar); exportação CSV e impressão/PDF.
- **Importar extrato** (v0.7): OFX (conta e cartão, SGML e XML), CSV e Excel (.xlsx, sem biblioteca), com mapeamento de
  colunas lembrado por banco; revisão linha a linha; categoria sugerida (aprendida + palavras-chave); parcelas "k/n" viram compra
  parcelada sem duplicar entre extratos; pagamento de fatura e saldo anterior não viram despesa; reimportação não duplica;
  conciliação com lançamentos pendentes; conferência com o saldo do banco e ajuste do saldo inicial.
- **Seletores com busca** para categorias, contas e cartões (sem acento/maiúscula), com criação rápida de categoria.
- **Categorias**: subcategorias, cor, ícone, reordenar, excluir movendo os lançamentos.
- **Configurações**: tema de cores, modo claro/escuro/automático, cor de destaque, modo discreto, backup/restauração JSON.

## Lembretes diários (agendador grátis)

O plano grátis do Render dorme sem uso, então quem acorda o Plutus todo dia às 8h é o GitHub Actions (arquivo `.github/workflows/lembretes.yml`, grátis).

1. Invente um segredo comprido (ex.: 40 letras e números misturados).
2. No Render: serviço **plutus** → **Environment** → **Add Environment Variable** → `PLUTUS_CRON_SECRET` = o segredo → **Save Changes**.
3. No GitHub: repositório → **Settings** → **Secrets and variables** → **Actions** → **New repository secret**:
   - `PLUTUS_URL` = o endereço do site (ex.: `https://plutus-xxxx.onrender.com`)
   - `PLUTUS_CRON_SECRET` = o mesmo segredo do passo 2
4. Para testar: aba **Actions** → **Lembretes do Plutus** → **Run workflow**.

Enquanto o site está aberto, um relógio interno também manda os lembretes; cada aviso sai uma vez só por dia.

## Regras financeiras (onde ficam e por quê)

Tudo em `src/domain/` — funções puras, sem React, cobertas por testes.

| Regra | Arquivo |
|---|---|
| Dinheiro sempre em centavos inteiros | `money.ts` |
| Parcelas somam o total exato (centavos extras na 1ª) | `money.ts` |
| Compra no dia do fechamento ou depois vai para a próxima fatura | `invoices.ts` |
| Fatura identificada pelo mês de vencimento | `invoices.ts` |
| Parcelado ocupa o limite inteiro; pagamento e estorno devolvem | `invoices.ts` |
| Só "pago" mexe no saldo; transferência não é receita nem despesa | `ledger.ts` |
| Pagamento de fatura não é despesa (as compras já são) | `ledger.ts` |
| Receita futura nunca entra no disponível | `cashflow.ts` |
| Importação: impressão digital por linha (destino+data+valor+descrição+FITID+ordem), pois o FITID pode se repetir | `importers/plan.ts` |
| Meta: guardado = inicial + aportes − retiradas; aporte de outra conta vira transferência; excluir desfaz | `goals.ts` |
| Calendário: evento no dia em que o dinheiro se move; compra no cartão é informativa (sai na fatura) | `calendar.ts` |
| Orçamento: gasto = pago + cartão (mês da fatura) − estornos; previsto separado | `budget.ts` |
| Recorrência: ocorrência = (regra, data); gerar de novo nunca duplica; excluída não volta | `recurrence.ts` |
| Lançamento dividido: partes somam o total; cada parte conta na sua categoria; parcelas/estornos na mesma proporção (centavos exatos) | `splits.ts` |
| Investimento: valor = último valor informado ± aplicações/resgates depois dele; rendimento = valor + resgates − aplicações | `investments.ts` |
| Patrimônio = contas + investimentos − dívida de cartão | `reports.ts` |
| Planejamento: comprometido = recorrências + parcelas + contas a pagar do mês (cada lançamento em um grupo só); guardado = transferências das contas do dia a dia para reservas/investimentos | `planning.ts` |
| Dívida: saldo = último valor conhecido + juros mensais − pagamentos pagos (lançamentos ligados ou da recorrência da parcela) | `debts.ts` |
| Plano de quitação: orçamento mensal constante; parcela de dívida quitada reforça a próxima | `debts.ts` |

### Segurança (`server/`)

| Regra | Onde |
|---|---|
| Senha com scrypt e sal por usuário; nunca em texto | `auth.ts` |
| Sessão: token aleatório em cookie HttpOnly + SameSite=Lax; no banco só o hash; 30 dias, renovada com o uso | `auth.ts` |
| Toda rota de dados exige sessão e usa só o id do usuário da sessão | `app.ts` |
| CSRF: escrita só com corpo JSON e origem igual à do servidor | `app.ts` |
| Login: mesma resposta para e-mail inexistente e senha errada; limite de tentativas por conta e por IP | `app.ts` |
| Gravação com versão: versão desatualizada é recusada (409) dentro de uma transação | `app.ts` |
| Dados recebidos passam pela mesma validação/migração do backup | `src/store/migrate.ts` |
| Excluir conta apaga sessões e dados (ON DELETE CASCADE) | `db.ts` |

Validações (valor > 0, origem ≠ destino, pagamento ≤ restante da fatura, estorno ≤ compra,
conta com histórico não é excluída…) ficam em `src/store/actions.ts`.

## Arquitetura

```
src/
  domain/   regras financeiras puras + testes
  store/    estado, ações validadas, sincronização com a API, dados de exemplo
  ui/       React: páginas, componentes, gráficos em SVG
server/     API HTTP (node:http), autenticação, SQLite + testes
public/     manifesto, ícones e service worker (copiados para dist/ no build)
```

As regras financeiras rodam no navegador sobre um documento por usuário (`AppState`); o servidor guarda esse
documento com número de versão, autentica e isola. A persistência no cliente fica em `store/store.tsx` — as telas e
as regras não sabem que existe servidor. Se um dia for preciso consultar dados no servidor (ex.: Life OS,
relatórios por e-mail), o documento pode ser normalizado em tabelas sem mudar a API das telas.

## Próximas fases

1. ~~Orçamentos mensais por categoria~~ (v0.3)
2. ~~Calendário financeiro~~ (v0.4)
3. ~~Metas~~ (v0.5)
4. ~~Relatórios com períodos personalizados + PDF~~ (v0.6)
5. ~~Importação de CSV com mapeamento de colunas~~ (v0.7)
6. ~~Backend (API + banco), autenticação, isolamento por usuário~~ (v0.8) — falta: recuperar senha por e-mail,
   publicar (HTTPS) e uso offline com fila de alterações
7. Integração com o Life OS

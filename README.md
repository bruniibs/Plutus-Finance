# Plutus — finanças pessoais

Gerenciador financeiro pessoal inspirado no Mobills, com identidade própria.
Princípio: abrir o app e entender a situação financeira em poucos segundos — sem confundir
dinheiro **disponível**, **comprometido** e **previsto**.

## Rodar

```bash
npm install
npm run dev        # http://localhost:5173 com recarregamento automático
npm test           # testes das regras financeiras
npm run typecheck  # checagem de tipos
npm run build      # gera dist/index.html (arquivo único)
```

## O que tem nesta versão (v0.7)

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
- **Configurações**: tema claro/escuro/automático, cor de destaque, modo discreto, backup/restauração JSON.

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
| Patrimônio = contas (todas) − dívida de cartão no fim do mês | `reports.ts` |
| Meta: guardado = inicial + aportes − retiradas; aporte de outra conta vira transferência; excluir desfaz | `goals.ts` |
| Calendário: evento no dia em que o dinheiro se move; compra no cartão é informativa (sai na fatura) | `calendar.ts` |
| Orçamento: gasto = pago + cartão (mês da fatura) − estornos; previsto separado | `budget.ts` |
| Recorrência: ocorrência = (regra, data); gerar de novo nunca duplica; excluída não volta | `recurrence.ts` |

Validações (valor > 0, origem ≠ destino, pagamento ≤ restante da fatura, estorno ≤ compra,
conta com histórico não é excluída…) ficam em `src/store/actions.ts`.

## Arquitetura

```
src/
  domain/   regras financeiras puras + testes
  store/    estado, ações validadas, persistência (localStorage), dados de exemplo
  ui/       React: páginas, componentes, gráficos em SVG
```

A persistência está isolada em `store/store.tsx`. Trocar localStorage por uma API com banco e
login (fase de segurança/multiusuário) não exige mexer nas telas nem nas regras.

## Próximas fases

1. Orçamentos mensais por categoria
2. Calendário financeiro
3. Metas
4. Relatórios com períodos personalizados + PDF
5. Importação de CSV com mapeamento de colunas
6. Backend (API + banco), autenticação, isolamento por usuário
7. Integração com o Life OS

# ADR-0022 — Internacionalização: pt-BR, en e es desde a v0.1-R

- **Status:** Aprovada pelo PO (requisito) · Proposta (técnica)
- **Data:** 2026-12-07

## Contexto

O PO quer o Harness Studio completo em português brasileiro, inglês e espanhol, planejado desde já. A v0.1 tem todos os textos fixos em português no JSX e formatação manual de números e datas. Deixar a tradução para depois obrigaria a revisitar todas as telas.

## Decisão

1. **Catálogos por idioma** em `apps/desktop/src/i18n/locales/{pt-BR,en,es}.ts`, como objetos TypeScript tipados. O catálogo `en` define o tipo `Messages`, então uma chave ausente em `pt-BR` ou `es` é **erro de compilação**. Um teste de paridade também compara as chaves e os placeholders dos três catálogos. Sem biblioteca nova: um módulo próprio de cerca de 150 linhas usa `Intl.PluralRules`, `Intl.NumberFormat`, `Intl.DateTimeFormat` e `Intl.RelativeTimeFormat`.
2. **API:** `t('dispatcher.send', { harness })`, `plural('sessions.active', n)`, `fmt.number`, `fmt.percent`, `fmt.date`, `fmt.time` e `fmt.relative`. Componentes usam o hook `useT()`, que reage à troca de idioma sem recarregar.
3. **Fallback:** chave ausente em tempo de execução cai para `en` e registra um aviso em desenvolvimento. O Gate de release exige paridade 100% (teste de paridade verde).
4. **Seleção:** atividade Configurações → Idioma (Português (Brasil), English, Español). A aplicação é imediata e persiste em `settings.locale`, que já existe na v0.1. O padrão na primeira abertura vem de `navigator.language`: `pt*` → pt-BR, `es*` → es, qualquer outro → en.
5. **O que não se traduz:** código-fonte, identificadores, nomes de modelos e harnesses, comandos, caminhos e **mensagens originais dos agentes** e dos CLIs. Erros tipados do core trafegam como **código + parâmetros** (`E_PATH_NOT_FOUND`, `{ path }`) e a UI traduz. A mensagem crua do sistema operacional aparece como detalhe.
6. **Chat Zero-Cota:** as perguntas sugeridas e os rótulos das respostas usam o catálogo. O reconhecimento de intenção aceita sinônimos nos 3 idiomas (tabela por idioma no core, mesma função pura). Os dados (nomes de arquivos, commits) não são traduzidos.
7. **Acessibilidade:** `aria-label`, títulos e textos para leitores de tela também vêm do catálogo. O atributo `lang` do documento acompanha o idioma.
8. **Guarda de regressão:** um teste percorre `apps/desktop/src/**/*.tsx` e falha com texto literal em português ou espanhol fora dos catálogos, com uma lista de exceções explícita (marcas, nomes técnicos).

## Consequências

- **Positivas:** nenhuma tela nova nasce com texto fixo. A paridade é verificada pelo compilador e por um teste. Sem dependência nova.
- **Negativas:** migrar os textos existentes custa esforço na Fase R. A tradução espanhola precisa de revisão humana antes do Gate de release.

## Alternativas rejeitadas

| Alternativa | Motivo |
|---|---|
| i18next / react-intl | Dependência e runtime maiores que o necessário; `Intl` nativo cobre plurais e formatos |
| Traduzir na v0.3 | Retrabalho em todas as telas e risco de textos esquecidos |
| Tradução automática em tempo de execução | Inexata, exige rede e poderia traduzir conteúdo de agentes |

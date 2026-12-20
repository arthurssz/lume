# Segurança — Lume

- Etapa 1 é **100% local e demo**: sem backend, sem contas, sem dados reais, sem segredos.
- Nunca coloque chaves/tokens em variáveis `VITE_*` (elas vão para o bundle público).
- `npm run lint` inclui `check:secrets`, que procura padrões comuns de segredo no repo.
- Dados locais ficam no `localStorage` do aparelho; use **Exportar JSON** / **Apagar
  dados locais** no painel do negócio.
- Antes de qualquer uso real (etapas futuras): autenticação, autorização por negócio,
  LGPD (base legal, consentimento, retenção, exclusão, canal do titular) e testes
  de ponta a ponta com contas reais são pré-requisitos — não opcionais.
- Encontrou algo? Como é um projeto de portfólio demo, abra uma issue no repositório
  (quando ele existir) sem incluir dados pessoais.

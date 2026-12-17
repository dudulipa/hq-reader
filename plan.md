# HQ Reader — leitor de HQs em PDF (PWA)

App web instalável que lê HQs e mangás em PDF **direto do celular**, sem conta, sem API e sem servidor.
Os PDFs são importados pelo seletor de arquivos nativo (Arquivos, Downloads, iCloud, Google Drive…)
e ficam guardados no próprio aparelho (IndexedDB). Depois de instalado, funciona offline.

> Versão anterior (Electron + Google Drive API) foi substituída por esta.

## Stack

| Camada | Escolha |
|---|---|
| UI | React 19 + TypeScript + Tailwind v4 |
| Estado | Zustand |
| Build | Vite 7 + vite-plugin-pwa (service worker Workbox, manifest) |
| PDF | pdfjs-dist 5 **build legacy** (compatível com Safari/Chrome antigos) |
| Armazenamento | IndexedDB: `issues`, `files` (Blob do PDF), `covers` (JPEG), `progress` |
| Testes | Vitest + fake-indexeddb |

## Funcionalidades

**Biblioteca**
- Tela inicial de importação (um ou vários PDFs; arrastar e soltar no computador).
- Valida o arquivo (assinatura `%PDF-`), ignora duplicados, avisa PDFs com senha ou corrompidos.
- Gera a capa a partir da 1ª página; deduz a série pelo nome do arquivo (`Batman 001`, `Naruto Vol. 3`, `X-Men #12`…).
- Abas Séries / Todas as edições, busca, filtros (Lendo, Não lidas, Lidas), "Continuar lendo".
- Dentro da série: botão Começar / Continuar / Próxima Edição.
- Menu da edição (⋮ ou toque longo): marcar lida/não lida, mover de série, excluir. Renomear série.
- Pede armazenamento persistente e mostra o espaço usado.

**Leitor**
- Modos: página única, página dupla (capa isolada), rolagem contínua (webtoon).
- Ajuste: página inteira, altura, largura, 100%; zoom livre (pinça com dois dedos, Ctrl+roda, + −).
- Direção HQ (→) ou mangá (←).
- Toque: lados viram a página, centro mostra/esconde as barras; deslizar vira a página.
- Barra inferior com slider de páginas; botão Voltar do Android fecha o leitor.
- Teclado: ← → Espaço Shift+Espaço Home End F + − Ctrl+0 Esc.
- Pré-carrega as páginas N+1 e N+2; lê o PDF em pedaços (`PDFDataRangeTransport` sobre o Blob) para não estourar a memória.
- Limita o canvas a 16 MP (limite do iOS) e libera canvases fora da tela.
- Salva o progresso automaticamente; ao terminar, marca como lida e oferece a Próxima Edição.

## Estrutura

```
src/
  db/db.ts            IndexedDB (abrir, get, putMany em transação, delete)
  db/library.ts       importação, nomes/séries, progresso
  pdf/pdfRenderer.ts  carregar documento, renderizar, cache de canvas, capa
  pdf/layout.ts       spreads, escala, atalhos
  store/              useLibraryStore, useReaderStore, selectors
  components/         LibraryView, ReaderView, Cover, Sheet, Icon
public/icons/         ícones do app (192, 512, maskable, apple-touch)
scripts/copy-pdfjs-assets.mjs   copia cmaps/fontes/wasm do pdf.js para public/pdfjs
```

## Comandos

```powershell
npm install
npm run dev        # servidor de desenvolvimento (acessível pela rede local)
npm test           # testes
npm run build      # typecheck + build de produção em dist/
npm run preview    # serve o dist/ para testar
```

## Como usar no celular

O service worker (instalação e modo offline) só funciona em **HTTPS** (ou `localhost`).
Para usar de verdade, publique a pasta `dist/` em um host estático gratuito
(GitHub Pages, Netlify, Cloudflare Pages). O app usa caminhos relativos (`base: './'`), então funciona em subpasta.

1. Abra o endereço no navegador do celular.
2. Instale: **iPhone (Safari)** Compartilhar → Adicionar à Tela de Início; **Android (Chrome)** menu ⋮ → Instalar app.
3. Toque em Importar PDFs.

Os PDFs não saem do aparelho. Apagar os dados do site/navegador apaga a biblioteca.

## Limitações conhecidas

- iOS pode apagar dados de sites não instalados após semanas sem uso; instalar na tela inicial evita isso.
- Testado em emulação de celular no Chromium; ainda falta testar em iPhone e Android reais.
- Sem sincronização entre aparelhos (proposital: sem API nem conta).

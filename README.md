# 🚗 Controle de Veículos

Sistema de monitoramento da **saída e entrada de veículos** feito para celular (PWA):

- 🕐 Registra o **horário** da retirada e da devolução
- 🛣️ Registra a **quilometragem** inicial e final
- 📸 Bate **foto** no momento da retirada e no momento da devolução
- 📍 Captura a **localização (GPS)** no início e no fim
- 🗺️ Grava o **trajeto completo** durante o uso (com o app aberto)
- 👥 Vários **usuários** (equipe) com login próprio
- 💰 **100% gratuito**: Supabase (banco + fotos) tem plano grátis, hospedagem grátis (Netlify/Vercel/GitHub Pages) e os mapas são do OpenStreetMap (gratuitos)

---

## Passo a passo para colocar no ar

### 1️⃣ Criar a conta no Supabase (grátis)

1. Acesse <https://supabase.com> e crie uma conta gratuita.
2. Clique em **New project**, escolha um nome (ex.: `controle-veiculos`) e defina uma senha do banco.
3. Aguarde o projeto ficar verde (pronto).

### 2️⃣ Pegar a URL e a chave

1. No painel: **Project Settings → API**
2. Copie:
   - **Project URL** → cola em `SUPABASE_URL`
   - **anon public** key → cola em `SUPABASE_ANON_KEY`

Edite o arquivo `js/config.js`:

```js
export const SUPABASE_URL = 'https://xxxxxxxxxxxx.supabase.co';
export const SUPABASE_ANON_KEY = 'eyJhbGciOi...sua_chave_aqui...';
```

### 3️⃣ Criar o banco de dados

1. No painel: **SQL Editor → New query**
2. Abra o arquivo `supabase/schema.sql`, copie **todo** o conteúdo, cole no editor e clique em **Run**.
3. Isso cria as tabelas, a segurança, o bucket de fotos e os **2 veículos iniciais** (placas `ABC1234` e `DEF5678`).

> ✏️ Para trocar as placas: no painel do Supabase, vá em **Table Editor → vehicles** e edite as linhas.

### 4️⃣ Criar os usuários da equipe

- **Opção A (recomendada):** no painel: **Authentication → Users → Add user** → informe e-mail e senha de cada pessoa.
- **Opção B:** deixe as pessoas criarem conta pelo próprio app (botão "Criar conta"). Se escolher essa opção, em **Authentication → Sign In / Providers → Email** você pode desativar a confirmação de e-mail para não precisar confirmar caixa de entrada.

### 5️⃣ Testar no computador

O app precisa rodar via servidor (não abre direto com duplo clique). Uma opção simples:

```bash
cd controle-veiculos
npx serve .
```

Ou use a extensão **Live Server** do VS Code. Depois abra o endereço mostrado (ex.: `http://localhost:3000`).

### 6️⃣ Publicar de graça (Netlify — o mais fácil)

1. Acesse <https://app.netlify.com/drop>
2. **Arraste a pasta `controle-veiculos`** para a página.
3. Em segundos você recebe um endereço público (ex.: `https://nome-abc123.netlify.app`).

> Alternativas: GitHub Pages, Vercel ou Cloudflare Pages — todos gratuitos.

### 7️⃣ Instalar no celular (como aplicativo)

1. Abra o endereço no navegador do celular (Chrome no Android, Safari no iPhone).
2. **Android:** menu ⋮ → *Adicionar à tela inicial*.
3. **iPhone:** botão compartilhar → *Adicionar à Tela de Início*.
4. Vai ficar com ícone próprio, em tela cheia, parecendo app instalado.

> ⚠️ O **HTTPS** é obrigatório para câmera e GPS funcionarem — por isso use Netlify/Vercel (já dão HTTPS automático).

---

## Como usar no dia a dia

1. **Login:** marque **"Manter conectado"** (vem marcado por padrão) para entrar uma vez e ficar logado — no celular é o normal. Use o **olhinho 👁** ao lado da senha para conferir o que digitou.
2. **Retirada:** o motorista abre o app → escolhe o veículo → informa a KM → tira a foto → confirma. O horário e a localização são gravados automaticamente.
3. **Durante o uso:** o trajeto GPS é gravado enquanto o app estiver aberto (a tela fica acesa automaticamente).
4. **Devolução:** toca em **Encerrar viagem** → informa a KM final → tira a foto → confirma.
5. **Consulta:** na aba **Histórico** aparece tudo: quem pegou, horários, KM, fotos e o mapa do trajeto.

> O visual segue o **Material Design do Android (Lollipop)**: fonte Roboto, barra azul de aplicativo, cartões com sombra, campos com linha inferior e ícones do Material Icons.

---

## Limitações importantes (transparência)

- **Trajeto GPS:** gravado apenas enquanto o app estiver aberto no celular. Ao trocar de app ou bloquear a tela, o rastreamento para (limite do navegador — nenhum site/app web consegue gravar GPS em segundo plano sem virar aplicativo nativo). Horários, KM, fotos e localização de início/fim **nunca são perdidos**, pois são salvos ao confirmar.
- **Plano grátis do Supabase:** para 2 placas e uso normal é mais que suficiente (o limite do plano gratuito é bem alto para esse volume).
- As fotos ficam num bucket **público para leitura** (qualquer pessoa com o endereço pode ver). Para uso mais restrito, dá para trocar para URLs assinadas — é uma melhoria futura.

---

## Estrutura do projeto

```
controle-veiculos/
├── index.html            ← tela principal (login, início, histórico, modais)
├── manifest.webmanifest  ← configuração do PWA (app instalável)
├── icon.svg              ← ícone do aplicativo
├── sw.js                 ← service worker (funciona offline)
├── css/styles.css        ← visual (mobile-first)
├── js/
│   ├── config.js         ← ⚠️ URL e chave do Supabase (VOCÊ EDITA ESTE)
│   └── main.js           ← toda a lógica: login, viagens, GPS, fotos, mapa
└── supabase/
    └── schema.sql        ← banco de dados (rode no SQL Editor do Supabase)
```

---

## Solução de problemas

| Problema | Solução |
|---|---|
| "Configuração pendente" na tela | Preencha `js/config.js` com URL e chave do Supabase |
| Câmera/GPS não funcionam | O endereço precisa ser **HTTPS** (use Netlify/Vercel) |
| Foto não envia | Verifique se rodou o `schema.sql` (bucket `fotos-viagens` deve existir) |
| "E-mail não confirmado" | Desative a confirmação em Authentication → Sign In / Providers → Email |
| Erro de permissão no banco | Rode o `schema.sql` inteiro novamente (as policies são recriadas com segurança) |

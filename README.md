# DeckSound

Soundboard para Windows: toca MP3, WAV e OGG, com atalhos globais e envio para microfone virtual.

## Uso

- O menu lateral tem uma **mesa** por grupo de sons, além de **Todos os sons**. O **+** cria uma mesa; **Adicionar capa** coloca uma imagem no topo dela. A seta no canto de um botão abre volume, repetição, nome, foto e mesa.
- Cada mesa pode ter **categorias** (abas abaixo da capa): **+ Categoria** cria, o clique duplo renomeia e o **×** exclui.
- Ao escolher uma capa ou foto, arraste a imagem e use o zoom para enquadrar.
- Dê um clique duplo no nome da mesa para renomear. Excluir uma mesa não apaga os sons.
- Nos ajustes de um botão, **Adicionar foto** coloca uma imagem PNG ou JPG nele.
- Arraste um botão sobre outro para mudar a ordem, ou sobre uma mesa no menu lateral para movê-lo.
- O quadrado no canto de um botão que está tocando para só aquele som. **Parar tudo**, no canto inferior direito, aparece enquanto há som tocando e para todos.
- Na primeira abertura aparece um guia do VB-CABLE e da chave do Freesound. O botão **?** abre o guia de novo.
- **Adicionar sons** reúne os arquivos do computador e a busca no Freesound.
- **Configurações** tem o áudio (dispositivos e volumes), a chave do Freesound, o atalho de parar tudo, a bandeja do sistema e o início com o Windows.
- O botão de repetição (setas em círculo) faz o som tocar sem parar. Clique no som de novo (ou use o atalho) para parar.
- **+ Categoria** cria uma aba. Sons adicionados com a aba aberta já entram nela, e o seletor no cartão move um som de categoria.
- Excluir uma categoria não apaga os sons.

## Buscar no Freesound

1. Crie uma conta no [Freesound](https://freesound.org/) e gere uma chave em [apiv2/apply](https://freesound.org/apiv2/apply).
2. Em **Configurações**, cole a chave. Ela fica criptografada em `%APPDATA%\DeckSound\freesound.key`.
3. Busque em inglês, ouça e clique em **+ Leve** (download menor) ou **+ Alta** (melhor qualidade). O MP3 é salvo em `%APPDATA%\DeckSound\sounds`.

A API é gratuita só para [uso não comercial](https://freesound.org/docs/api/terms_of_use.html). Sons CC BY e CC BY-NC exigem crédito ao autor; passe o mouse sobre o som para ver autor e licença. A busca mostra áudios de até 10 minutos. As duas opções são os MP3 de prévia do site, não o arquivo original.

## Controle pelo celular

1. No PC, abra **Configurações → Celular** e ligue **Controlar pelo celular**.
2. Com o celular na mesma rede Wi-Fi, leia o QR code.
3. Os botões tocam no PC. Embaixo de cada um, **∞** liga a repetição e **■** para só aquele som. No menu do navegador, use **Adicionar à tela inicial** para criar um atalho.

Se a página não abrir, permita o DeckSound no firewall do Windows e no antivírus. A conexão não é criptografada: use só na sua rede de casa. **Desconectar celulares** troca o código de acesso.

## Backup

Em **Configurações → Backup**, **Exportar** grava sons, fotos e categorias em um arquivo `.decksound`. **Importar** acrescenta o conteúdo ao que já existe, sem apagar nada. Dispositivos de áudio e a chave do Freesound não vão no arquivo.

## Rodar

Requer o [Node.js](https://nodejs.org/) 22.12 ou mais novo.

```powershell
npm install
npm start
```

A primeira execução baixa o Electron e pode demorar um pouco.

Se o `npm install` falhar com `SELF_SIGNED_CERT_IN_CHAIN` (comum em redes com proxy corporativo ou antivírus que inspeciona HTTPS), faça o Node usar os certificados do Windows e tente de novo:

```powershell
$env:NODE_USE_SYSTEM_CA = '1'
```

## Gerar o instalador

```powershell
npm run dist
```

O instalador sai em `release\DeckSound-Setup-<versão>.exe`. Ele não inclui o VB-CABLE, que é baixado do [site oficial](https://vb-audio.com/Cable/). Distribuí-lo junto depende de um acordo com a VB-Audio.

## Para os outros ouvirem (Discord, jogos, chamadas)

1. Instale o [VB-CABLE](https://vb-audio.com/Cable/) como administrador e reinicie o PC.
2. No DeckSound:
   - **Microfone virtual**: `CABLE Input`
   - **Seu microfone**: o seu microfone real, para sua voz ir junto
3. No Discord ou no jogo, escolha `CABLE Output` como microfone.
4. No Discord, desative a supressão de ruído (Krisp) e o cancelamento de eco. Eles costumam cortar os sons.

Sua voz só chega aos outros enquanto o DeckSound está aberto.

## Observações

- Os sons não são copiados: se você mover ou apagar o arquivo original, adicione de novo.
- Atalhos do teclado numérico exigem o Num Lock ligado.
- Se um atalho não funcionar dentro de um jogo que roda como administrador, abra o DeckSound como administrador.
- A configuração fica em `%APPDATA%\DeckSound\config.json`.

# Bon's Burgers — Turno da Noite

Fan game não oficial, no estilo FNAF 1, ambientado no universo de *The Walten Files*.
Os personagens e cenários vêm das referências em `images/`. Iluminação, filtro CCTV/VHS e todos os sons são gerados em código (canvas + WebAudio).

## Como rodar
```
python3 -m http.server 8080
```
Abra http://localhost:8080 e use fones de ouvido.
Aberto direto pelo arquivo (`file://`), o navegador bloqueia a leitura de pixels e o filtro VHS completo é desativado.

## Assets
`assets/` é gerada a partir de `images/` (recorte de fundo, corte de bordas, redução e closes dos rostos):
```
python3 tools/build_assets.py      # requer Pillow
```

## Controles
| Ação | Mouse | Teclado |
|---|---|---|
| Olhar para os lados | mouse nas bordas | ← → |
| Monitor | passar o mouse na barra inferior | ESPAÇO / S |
| Porta esq. / dir. | botão vermelho | Q / E |
| Luz esq. / dir. | botão branco | A / D |
| Câmeras | clicar na sala na planta | 1–9, 0 (=10), ↑ ↓ |
| Parar a fita da Susan | clicar no gravador da mesa | M |
| Pausar / menu do jogo | botão **II MENU** no topo da tela | ESC / P |
| Volume (fica salvo) | **Configurações** (geral, efeitos, ambiente, fitas, chuvisco) | - / + (geral) |

## História
Você é o **Richie**, zelador do turno da noite da Bon's Burgers (8262 Cross St., Brighton, Michigan). O restaurante não tem guarda noturno. As 5 noites vão de **15 a 19 de julho de 1974**; no dia 20 a Bon's Burgers fecha. Na mesa ficaram as fitas da engenheira **Susan Woodings**, gravadas em junho, antes de ela sumir no backstage no dia 30. Baseado na série The Walten Files (Martin Walls), conforme o wiki: https://thewaltenfiles.wiki.gg/

## Animatrônicos
Como na série, **Bon e Sha ficam no palco principal** e **Banny no palco dela, do lado** (CAM 01, Showstoppers Stage); o **Boozoo** tem o palco próprio na Game Zone. Eles andam sala por sala até as portas. Na câmera eles ficam **parados, no escuro**; quando você fica olhando demais, os olhos acendem. Se um deles se mexe enquanto você olha, a câmera corta.

| Quem | Caminho | Porta |
|---|---|---|
| Bon | Palco → Backstage → Employees Only → Hallway B | esquerda |
| Banny | Palco dela (ao lado do principal) → Dining Area → Kitchen → Hallway B | esquerda |
| Sha | Palco → Dining Area → Restrooms → Hallway A | direita (e demora a ir embora) |
| Boozoo (Charles) | Game Zone, como o Foxy: não deixe ele sair | esquerda |

Jumpscare: ele entra pelo lado da porta e para na cara da câmera sacudindo a cabeça. **Sangue só aparece como easter egg** (1 em cada 30 vezes que o jogo abre).

## Noites
São **5 noites**. As noites 1 e 2 são de aprendizado; a partir da **3ª** todos se mexem bem mais e a energia acaba mais rápido. Na 5ª, a fita acaba.

## Menu de pausa e Configurações
Durante a noite, **ESC** (ou o botão **II MENU** no topo) pausa o jogo, inclusive o som e o relógio. Opções: Continuar · Configurações · Reiniciar noite · Sair para o menu.

**Configurações** (no menu inicial ou na pausa) tem o volume de cada parte do som e a **dificuldade**:

| Dificuldade | Animatrônicos | Gasto de energia |
|---|---|---|
| Fácil | 65% | 85% |
| Normal | 100% | 100% |
| Difícil | 130% | 112% |
| Pesadelo | 165% | 125% |

Tudo fica salvo no navegador. A dificuldade nova vale a partir da próxima noite.

## Câmeras (planta: `construcao.png`)
Fotos novas: CAM 02 salão de festas, CAM 04 vestiário (locker room), CAM 07 área infantil (kids area), CAM 05 escritório do Felix, CAM 08 entrada/balcão, CAM 13 cozinha, CAM 14 banheiros (o HUD e o mini-mapa que vinham nas imagens foram apagados e os logos trocados pelo desenho do Bon).
| | | | |
|---|---|---|---|
| 01 Showstoppers Stage | 02 Dining Area | 03 Backstage / Maintenance | 04 Employees Only |
| 05 Felix's Office | 06 Computer & Technicals | 07 Art Dept. / Bunny Smiles | 08 Lobby |
| 09 Hallway B (porta esq.) | 10 Hallway A (porta dir.) | 11 Game Zone / Poker Maze | 12 Generator Room |
| 13 Kitchen | 14 Restrooms | 15 Back Alley | 16 Entrance / Parking |

Rotas: veja a tabela em **Animatrônicos**.

## Visual
Sete câmeras (Dining, Backstage, Employees Only, Felix's Office, Computer & Technicals, Generator e Back Alley) usam **fotos reais de licença livre** (CC0 / domínio público) como fundo. Créditos em `CREDITS.md`. O Bon espera no estacionamento do menu, e a cabeça dele fica em cima do monitor da sala de segurança.

Fita de camcorder dos anos 80, no espírito de *The Walten Files*: cor quente e saturada, pretos leitosos, croma escorrendo, pouco chuvisco (ele só aparece em momentos de susto) e um zoom que "respira". As salas são visíveis de propósito: o medo vem do que está nelas.

Os animatrônicos balançam devagar, às vezes estão de costas e **viram a cabeça para a lente** quando você abre a câmera, e se você ficar olhando demais **eles olham de volta** com olhos humanos.

**Coisas que não deviam estar lá** (mais frequentes a cada hora e noite): olhos piscando no escuro, um balão subindo sozinho e a fita que **pausa** e volta com algo diferente. O que aparece numa câmera continua lá enquanto você olha.

Na sala de segurança, uma **câmera no canto do teto** filma você e às vezes vira para te olhar.

## Som
Reverb de prédio vazio, drone grave contínuo, rangidos, pancadas e arrastos distantes, a música do palco tocando sozinha, sussurros, crianças rindo, batimento cardíaco que acelera com o perigo, e tom próprio em cada sala (gerador, chuva no beco/estacionamento, lâmpada dos banheiros, geladeira da cozinha, computadores, fliperama).

## Sala de segurança
Baseada na arte **Sala de Segurança do Bons Burger** (`assets/office_room.jpg`, sem o HUD que vinha desenhado nela).
- Parede com o mural de dicas de segurança ("NÃO ENTRE EM PÂNICO!"), o cartaz grande do Bons Burger, o pôster DIVERSÃO, relógio e lâmpada pendurada que falha.
- Portas nas paredes laterais (◀ HALLWAY B / HALLWAY A ▶), com persiana de aço que desce em perspectiva. Botões de PORTA e LUZ ao lado de cada janela.
- As duas janelas da sala: com a luz acesa, mostram quem vem pelo corredor.
- As três TVs da mesa mostram CAM 01, 02 e 11 ao vivo. Às vezes a cabeça do Bon aparece em cima da TV do meio.
- Ventilador girando, caneca, telefone, gravador de rolo com as fitas da engenheira **Susan Woodings** (uma por noite, com legenda) e uma câmera no teto que às vezes vira para você.

## Personagens
- **Bon**: Palco → Backstage → Employees Only → Hallway B → porta esquerda. Congela enquanto você o observa, levanta a cabeça no palco se você ficar olhando e chora quando para na sua porta. Quando a energia acaba, é ele quem aparece.
- **Banny** (com a Susan Woodings dentro): palco dela → Dining → Kitchen → Hallway B → porta esquerda. Na porta fechada, força a maçaneta e desiste chorando.
- **Sha**: Palco → Dining → Restrooms (escondida numa cabine) → Hallway A → porta direita. Ela **demora a sair**: só vai embora depois de 22 a 40 s de porta fechada, enquanto a energia escorre. Na porta, aparece colada na lente da CAM 10 (Hallway A), encarando.
- **Boozoo (Charles Brook)**: o mágico de cartola, no palco dele (CAM 11, Game Zone). Quanto mais perto de sair, mais o rosto some num rabisco. Avança com o monitor abaixado e corre pelo Hallway B. Feche a porta esquerda. Cada batida custa energia.
- **Gbon Man**: sentado, inerte, no salão escuro. Se a cadeira dele estiver vazia, ele está no escritório. Levante o monitor em menos de 2 s.
- **Shadow**: easter egg quase imperceptível, no fundo dos corredores ou grudado no teto. Não mata, mas drena energia e distorce o sinal.
- **Rocket**: o boneco de coelho cinza que o Felix escondeu no backstage.

## Depuração
`?debug` libera as teclas: `F` Gbon no escritório · `G` Shadow · `O` energia em 3% · `T` +1 hora · `C` Charles sai · `H` Sha na porta.
`?debug&cena=cam1` … `cam16` (com `&odd=eyes|balloon|freeze` força um evento; `cena=office&odd` vira a câmera do teto, `&pan=0..260` posiciona a visão, `&fecha` baixa a porta esquerda), `office`, `luzL`, `luzR`, `gbon`, `low`, `menu`, `som` (Configurações), `pausa` (noite 2 pausada), `js_bon`/`js_suzie`/`js_sha`/`js_charles`, `final` (o susto final depois da noite 5; `&ft=8` congela num instante) montam (com `&sangue` liga o easter egg do sangue) uma cena direto, com a IA parada. Extras: `&ch=0..3` (estágio do Boozoo), `&olhar` (já olhando o palco há tempo), `&raw` (sem filtro).

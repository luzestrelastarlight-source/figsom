# figsom 🔊

Ferramenta open source, em português e sem dependências de npm, para preparar
**figurinhas do WhatsApp com som**: ela converte um vídeo (ou foto + áudio)
nos dois arquivos que o WhatsApp usa por baixo dos panos, já nos limites
certos e com o vínculo entre imagem e som carimbado.

## Como uma figurinha com som funciona de verdade

Não existe "áudio dentro do .webp". Uma figurinha sonora são **dois arquivos
ligados**:

1. **`figurinha.webp`** — WebP 512×512 (animado, se a entrada for vídeo/GIF)
   com um bloco EXIF (tag `0x5741`) contendo JSON com nome do pacote, autor
   e `sound-sha256`: o SHA-256 (base64) do arquivo de som.
2. **`figurinha.ogg`** — áudio Ogg/Opus mono 48 kHz.

Quem envia (um bot via [Baileys](https://github.com/WhiskeySockets/Baileys),
por exemplo) sobe os dois arquivos e monta a mensagem no envelope que o
WhatsApp usa para figurinha sonora (campo `134` → `stickerMessage` com o
áudio no campo `26`). O Baileys ainda não conhece esses campos, então o
envio exige montar os bytes do protobuf à mão — **esse envio ainda não faz
parte do figsom** (é o próximo passo do projeto, ajuda é bem-vinda). Hoje o
figsom cuida da parte chata e fácil de errar: conversão, limites e vínculo.

## Requisitos

- Node.js 18+
- `ffmpeg` e `ffprobe` no PATH (com `libwebp_anim` e `libopus`)

## Uso

```bash
git clone https://github.com/luzestrelastarlight-source/figsom.git
cd figsom

# vídeo: usa o som do próprio vídeo
node figsom.js meme.mp4

# foto + som separado
node figsom.js foto.png som.mp3

# trecho específico, com nome de pacote/autor no EXIF
node figsom.js meme.mp4 --inicio 5 --duracao 8 --nome meme \
  --pacote "Meus Memes" --autor "Seu Nome"
```

Saída: `figurinha.webp` + `figurinha.ogg` (ou o `--nome` que você passar).

Para conferir o que foi gerado (chunks do WebP, metadados e se o hash do
som confere):

```bash
node figsom.js --inspecionar figurinha.webp figurinha.ogg
```

### Como biblioteca

```js
const { converter, inspecionar } = require('./figsom.js')

const r = converter({
  entrada: 'meme.mp4',      // vídeo, GIF ou foto
  audio: null,              // opcional: som separado (senão usa o do vídeo)
  pastaSaida: 'saida',
  nome: 'meme',
  duracao: 10,              // segundos, máximo 30
  pacote: 'Meus Memes',
  autor: 'Seu Nome',
})
// r.webp, r.ogg, r.bytesWebp, r.bytesOgg, r.hashSom, r.metadados
```

## Limites que a ferramenta respeita

| Item | Limite |
|---|---|
| Figurinha | WebP 512×512, até ~950 KB (escada de fps/qualidade até caber) |
| Som | Ogg/Opus mono 48 kHz, até ~950 KB (64 → 48 → 32 kbit/s) |
| Duração | até 30 s |

Detalhes aprendidos na prática:

- O **player do WhatsApp corta o som por volta de 30 s** — não adianta
  mandar 1 minuto, ele para no meio. Som curto (até ~10 s) pode repetir em
  loop; acima disso toca uma vez.
- MP3 com **capa de álbum embutida** precisa do `-vn -map 0:a:0`, senão o
  `.ogg` nasce com um "vídeo" dentro e o WhatsApp falha em silêncio.
- O mimetype do áudio no envio tem que ser `audio/ogg; codecs=opus`;
  `audio/ogg` puro faz a figurinha tocar muda.
- Figurinha com som é recurso recente e ainda em liberação gradual: em
  aparelhos/versões sem suporte ela pode aparecer muda ou não suportada.

## Testes

```bash
npm test   # gera mídia sintética com ffmpeg e confere conversão + EXIF
```

## Estado do projeto / próximos passos

- [x] Conversão vídeo/foto + áudio → WebP 512×512 + Ogg/Opus nos limites
- [x] EXIF com pacote/autor/`sound-sha256` e comando `--inspecionar`
- [ ] Envio via Baileys (envelope campo 134) como módulo opcional
- [ ] Publicar no npm

Achou um bug ou tem um caso que não converte? Abre uma issue com o comando
usado e a saída do `--inspecionar`. Pull request é bem-vindo.

## Aviso

Projeto independente, sem afiliação com WhatsApp ou Meta. O formato da
figurinha sonora vem de engenharia reversa da comunidade e pode mudar em
versões futuras do WhatsApp. Use só mídia que você tem direito de usar.

## Licença

MIT

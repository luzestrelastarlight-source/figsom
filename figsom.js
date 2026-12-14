#!/usr/bin/env node
'use strict'
/**
 * figsom — prepara os dois arquivos de uma figurinha do WhatsApp com som.
 *
 * Uma figurinha com som NÃO é um arquivo só: são dois arquivos ligados.
 *   1. sticker.webp — WebP 512x512 (animado quando a entrada é vídeo/GIF)
 *      com um bloco EXIF (tag 0x5741) contendo JSON com nome do pacote,
 *      autor e "sound-sha256": o SHA-256 (base64) do áudio.
 *   2. som.ogg — áudio Ogg/Opus mono 48 kHz.
 *
 * Quem envia (bot via Baileys, por exemplo) sobe os dois arquivos e monta
 * a mensagem no envelope que o WhatsApp usa para figurinha sonora
 * (campo 134 -> stickerMessage com o áudio no campo 26). Esse envio ainda
 * não faz parte desta ferramenta: aqui a gente converte, limita tamanho e
 * duração, carimba o vínculo EXIF e confere o resultado.
 *
 * Sem dependências de npm. Requer Node.js 18+ e ffmpeg/ffprobe no PATH.
 */
const { execFileSync } = require('child_process')
const crypto = require('crypto')
const fs = require('fs')
const path = require('path')

const TAMANHO = 512
const MAX_BYTES = 950_000 // folga abaixo do teto prático de ~1 MB por arquivo
const MAX_SEGUNDOS = 30 // o player do WhatsApp corta o som por volta de 30 s

// ---------------------------------------------------------------- utilidades

function rodar(cmd, args) {
  return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
}

function sondar(arquivo) {
  const saida = rodar('ffprobe', [
    '-v', 'error', '-show_entries', 'stream=codec_type,codec_name,width,height',
    '-show_entries', 'format=duration', '-of', 'json', arquivo,
  ])
  const dados = JSON.parse(saida)
  const streams = dados.streams || []
  return {
    duracao: Number(dados.format?.duration) || 0,
    temVideo: streams.some((s) => s.codec_type === 'video'),
    temAudio: streams.some((s) => s.codec_type === 'audio'),
    // imagem parada também aparece como "video" no ffprobe; o codec entrega
    ehImagem: streams.some((s) => s.codec_type === 'video' &&
      ['png', 'mjpeg', 'jpeg', 'bmp', 'webp'].includes(s.codec_name)),
  }
}

function sha256Base64(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('base64')
}

// ------------------------------------------------------------- EXIF do WebP
// Estrutura clássica dos pacotes de figurinha: TIFF little-endian com uma
// única entrada, tag 0x5741 ("WA"), tipo 7 (undefined), valor = JSON UTF-8.

function montarExif(metadados) {
  const json = Buffer.from(JSON.stringify(metadados), 'utf8')
  const cabecalho = Buffer.from([
    0x49, 0x49, 0x2a, 0x00, // "II" + 42 (little-endian)
    0x08, 0x00, 0x00, 0x00, // offset do primeiro IFD
    0x01, 0x00, // 1 entrada
    0x41, 0x57, // tag 0x5741
    0x07, 0x00, // tipo 7 (undefined)
    0x00, 0x00, 0x00, 0x00, // quantidade (preenchida abaixo)
    0x16, 0x00, 0x00, 0x00, // offset dos dados (22)
  ])
  cabecalho.writeUInt32LE(json.length, 14)
  return Buffer.concat([cabecalho, json])
}

function lerChunksWebp(buffer) {
  if (buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WEBP') {
    throw new Error('arquivo não é um WebP (cabeçalho RIFF/WEBP ausente)')
  }
  const chunks = []
  let pos = 12
  while (pos + 8 <= buffer.length) {
    const tipo = buffer.toString('ascii', pos, pos + 4)
    const tamanho = buffer.readUInt32LE(pos + 4)
    chunks.push({ tipo, inicio: pos, dados: buffer.subarray(pos + 8, pos + 8 + tamanho) })
    pos += 8 + tamanho + (tamanho % 2)
  }
  return chunks
}

/** Devolve um novo WebP com o EXIF de figurinha (substituindo o anterior). */
function carimbarExif(webp, metadados) {
  const chunks = lerChunksWebp(webp).filter((c) => c.tipo !== 'EXIF')
  const exif = montarExif(metadados)
  const partes = []
  for (const chunk of chunks) {
    const dados = Buffer.from(chunk.dados)
    if (chunk.tipo === 'VP8X' && dados.length >= 1) dados[0] |= 0x08 // flag EXIF
    partes.push(chunk.tipo, dados)
  }
  partes.push('EXIF', exif)

  let corpo = Buffer.alloc(0)
  for (let i = 0; i < partes.length; i += 2) {
    const tipo = Buffer.from(partes[i], 'ascii')
    const dados = partes[i + 1]
    const tamanho = Buffer.alloc(4)
    tamanho.writeUInt32LE(dados.length, 0)
    const preenchimento = dados.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0)
    corpo = Buffer.concat([corpo, tipo, tamanho, dados, preenchimento])
  }
  const cabecalho = Buffer.alloc(12)
  cabecalho.write('RIFF', 0, 'ascii')
  cabecalho.writeUInt32LE(corpo.length + 4, 4)
  cabecalho.write('WEBP', 8, 'ascii')
  return Buffer.concat([cabecalho, corpo])
}

/** Lê os metadados de figurinha de um WebP. Devolve {} se não houver EXIF. */
function lerExif(webp) {
  const chunk = lerChunksWebp(webp).find((c) => c.tipo === 'EXIF')
  if (!chunk) return {}
  const texto = chunk.dados.toString('utf8')
  const inicio = texto.indexOf('{')
  if (inicio < 0) return {}
  try { return JSON.parse(texto.slice(inicio)) } catch { return {} }
}

// ---------------------------------------------------------------- conversão

function converterAudio(origem, destino, { inicio = 0, duracao = MAX_SEGUNDOS } = {}) {
  // -vn -map 0:a:0 evita capa de álbum embutida virar "vídeo" dentro do .ogg,
  // o que faz o WhatsApp falhar em silêncio na reprodução.
  for (const bitrate of ['64k', '48k', '32k']) {
    rodar('ffmpeg', [
      '-y', '-v', 'error', '-ss', String(inicio), '-t', String(duracao),
      '-i', origem, '-vn', '-map', '0:a:0',
      '-c:a', 'libopus', '-b:a', bitrate, '-ac', '1', '-ar', '48000',
      '-application', 'audio', '-map_metadata', '-1', '-f', 'ogg', destino,
    ])
    if (fs.statSync(destino).size <= MAX_BYTES) return bitrate
  }
  throw new Error('áudio continua acima de 950 KB mesmo a 32 kbit/s; encurte o trecho')
}

function converterImagem(origem, destino, { inicio = 0, duracao = MAX_SEGUNDOS, animado = true } = {}) {
  const filtroBase =
    `scale=${TAMANHO}:${TAMANHO}:force_original_aspect_ratio=decrease,` +
    `pad=${TAMANHO}:${TAMANHO}:(ow-iw)/2:(oh-ih)/2:color=0x00000000`
  // escada de qualidade/fps até caber no teto prático do WhatsApp
  const tentativas = animado
    ? [[15, 70], [12, 55], [10, 45], [8, 35], [6, 25]]
    : [[null, 80], [null, 60], [null, 40]]
  for (const [fps, qualidade] of tentativas) {
    const filtro = fps ? `${filtroBase},fps=${fps}` : filtroBase
    const args = ['-y', '-v', 'error']
    if (animado) args.push('-ss', String(inicio), '-t', String(duracao))
    args.push('-i', origem, '-vf', filtro, '-an',
      '-vcodec', animado ? 'libwebp_anim' : 'libwebp',
      '-lossless', '0', '-q:v', String(qualidade), '-loop', '0', destino)
    rodar('ffmpeg', args)
    if (fs.statSync(destino).size <= MAX_BYTES) return { fps, qualidade }
  }
  throw new Error('figurinha continua acima de 950 KB; use um trecho mais curto ou mais simples')
}

/**
 * Converte imagem/vídeo (+ áudio opcional) no par sticker.webp + som.ogg.
 * Sem arquivo de áudio, usa o som do próprio vídeo.
 */
function converter({
  entrada, audio = null, pastaSaida = '.', nome = 'figurinha',
  inicio = 0, duracao = MAX_SEGUNDOS, pacote = 'figsom', autor = 'figsom',
} = {}) {
  if (!entrada || !fs.existsSync(entrada)) throw new Error(`entrada não encontrada: ${entrada}`)
  if (audio && !fs.existsSync(audio)) throw new Error(`áudio não encontrado: ${audio}`)
  duracao = Math.min(Math.max(Number(duracao) || MAX_SEGUNDOS, 0.1), MAX_SEGUNDOS)

  const info = sondar(entrada)
  const fonteAudio = audio || (info.temAudio ? entrada : null)
  if (!fonteAudio) {
    throw new Error('sem som: a entrada não tem áudio — passe um arquivo de áudio como segundo argumento')
  }

  fs.mkdirSync(pastaSaida, { recursive: true })
  const caminhoWebp = path.join(pastaSaida, `${nome}.webp`)
  const caminhoOgg = path.join(pastaSaida, `${nome}.ogg`)

  const bitrate = converterAudio(fonteAudio, caminhoOgg, { inicio, duracao })
  const som = fs.readFileSync(caminhoOgg)
  const hashSom = sha256Base64(som)

  const animado = !info.ehImagem
  const { fps, qualidade } = converterImagem(entrada, caminhoWebp, { inicio, duracao, animado })

  const metadados = {
    'sticker-pack-id': `figsom-${crypto.randomUUID()}`,
    'sticker-pack-name': pacote,
    'sticker-pack-publisher': autor,
    emojis: ['🔊'],
    'sound-sha256': hashSom,
  }
  const webpCarimbado = carimbarExif(fs.readFileSync(caminhoWebp), metadados)
  fs.writeFileSync(caminhoWebp, webpCarimbado)

  return {
    webp: caminhoWebp, ogg: caminhoOgg,
    bytesWebp: webpCarimbado.length, bytesOgg: som.length,
    duracaoSegundos: Math.min(info.duracao || duracao, duracao),
    animado, fps, qualidade, bitrate, hashSom, metadados,
  }
}

/** Confere um sticker.webp: chunks, metadados e (se dado) o hash do som. */
function inspecionar(caminhoWebp, caminhoOgg = null) {
  const webp = fs.readFileSync(caminhoWebp)
  const chunks = lerChunksWebp(webp).map((c) => c.tipo)
  const metadados = lerExif(webp)
  const resultado = {
    arquivo: caminhoWebp, bytes: webp.length, chunks,
    animado: chunks.includes('ANIM'), metadados,
  }
  if (caminhoOgg) {
    resultado.hashSomConfere =
      metadados['sound-sha256'] === sha256Base64(fs.readFileSync(caminhoOgg))
  }
  return resultado
}

// ---------------------------------------------------------------------- CLI

function ajuda() {
  console.log(`figsom — prepara figurinha do WhatsApp com som (sticker.webp + som.ogg)

Uso:
  node figsom.js <video-ou-imagem> [audio] [opções]
  node figsom.js --inspecionar <sticker.webp> [som.ogg]

Exemplos:
  node figsom.js meme.mp4                  usa o som do próprio vídeo
  node figsom.js foto.png som.mp3          foto + som separado
  node figsom.js meme.mp4 --duracao 8 --nome meme

Opções:
  --saida <pasta>     pasta de saída (padrão: .)
  --nome <nome>       nome base dos arquivos (padrão: figurinha)
  --inicio <seg>      começa o trecho neste segundo (padrão: 0)
  --duracao <seg>     duração máxima, até 30 (padrão: 30)
  --pacote <nome>     nome do pacote no EXIF (padrão: figsom)
  --autor <nome>      autor no EXIF (padrão: figsom)
  --ajuda             mostra esta ajuda

Limites: WebP 512x512 e Ogg/Opus mono 48 kHz, cada arquivo até ~950 KB.
O player do WhatsApp corta o som por volta de 30 s; som curto (até ~10 s)
pode repetir em loop. Enviar a figurinha (envelope do Baileys) ainda não
faz parte desta ferramenta — veja o README.`)
}

function principal(argv) {
  const args = [...argv]
  if (!args.length || args.includes('--ajuda') || args.includes('-h')) return ajuda()

  if (args[0] === '--inspecionar') {
    console.log(JSON.stringify(inspecionar(args[1], args[2] || null), null, 2))
    return
  }

  const opcoes = {}
  const posicionais = []
  for (let i = 0; i < args.length; i++) {
    if (args[i].startsWith('--')) opcoes[args[i].slice(2)] = args[++i]
    else posicionais.push(args[i])
  }
  const resultado = converter({
    entrada: posicionais[0],
    audio: posicionais[1] || null,
    pastaSaida: opcoes.saida || '.',
    nome: opcoes.nome || 'figurinha',
    inicio: Number(opcoes.inicio) || 0,
    duracao: Number(opcoes.duracao) || MAX_SEGUNDOS,
    pacote: opcoes.pacote || 'figsom',
    autor: opcoes.autor || 'figsom',
  })
  console.log(`Figurinha pronta:
  ${resultado.webp} (${resultado.bytesWebp} bytes${resultado.animado ? `, animada ${resultado.fps} fps` : ', parada'})
  ${resultado.ogg} (${resultado.bytesOgg} bytes, Opus ${resultado.bitrate} mono 48 kHz)
  sound-sha256 no EXIF: ${resultado.hashSom}
Confira com: node figsom.js --inspecionar ${resultado.webp} ${resultado.ogg}`)
}

if (require.main === module) {
  try { principal(process.argv.slice(2)) } catch (erro) {
    console.error('Erro:', erro.message)
    process.exit(1)
  }
}

module.exports = { converter, inspecionar, montarExif, lerExif, carimbarExif, sha256Base64 }

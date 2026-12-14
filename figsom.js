#!/usr/bin/env node
'use strict'
// figsom: cria sticker WebP 512x512 a partir de imagem/vídeo (conversão via ffmpeg)
const { execFileSync } = require('child_process')
const fs = require('fs')
const [, , entrada, saida = 'sticker.webp'] = process.argv
if (!entrada || !fs.existsSync(entrada)) {
  console.error('Uso: node figsom.js <imagem-ou-video> [saida.webp]')
  process.exit(1)
}
execFileSync('ffmpeg', ['-y', '-i', entrada, '-vf', 'scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000,fps=15', '-vcodec', 'libwebp', '-lossless', '0', '-q:v', '70', '-loop', '0', '-an', saida], { stdio: 'inherit' })
console.log('Sticker criado:', saida)

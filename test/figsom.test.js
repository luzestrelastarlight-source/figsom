'use strict'
const { test, before } = require('node:test')
const assert = require('node:assert')
const { execFileSync } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { converter, inspecionar, carimbarExif, lerExif } = require('../figsom.js')

let dir, video, foto, som
before(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'figsom-'))
  video = path.join(dir, 'video.mp4')
  foto = path.join(dir, 'foto.png')
  som = path.join(dir, 'som.mp3')
  execFileSync('ffmpeg', ['-y', '-v', 'error',
    '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=15:duration=2',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
    '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', video])
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi',
    '-i', 'color=c=red:size=200x200', '-frames:v', '1', foto])
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi',
    '-i', 'sine=frequency=880:duration=1', som])
})

test('vídeo com som vira par webp animado + ogg com hash conferindo', () => {
  const r = converter({ entrada: video, pastaSaida: dir, nome: 'v' })
  assert.ok(fs.existsSync(r.webp) && fs.existsSync(r.ogg))
  assert.ok(r.bytesWebp <= 950_000 && r.bytesOgg <= 950_000)
  const info = inspecionar(r.webp, r.ogg)
  assert.strictEqual(info.animado, true)
  assert.strictEqual(info.hashSomConfere, true)
  assert.strictEqual(info.metadados['sticker-pack-name'], 'figsom')
})

test('foto + áudio separado', () => {
  const r = converter({ entrada: foto, audio: som, pastaSaida: dir, nome: 'f', pacote: 'Meu Pacote', autor: 'Eu' })
  const info = inspecionar(r.webp, r.ogg)
  assert.strictEqual(info.hashSomConfere, true)
  assert.strictEqual(info.metadados['sticker-pack-name'], 'Meu Pacote')
  assert.strictEqual(info.metadados['sticker-pack-publisher'], 'Eu')
})

test('foto sem áudio dá erro claro', () => {
  assert.throws(() => converter({ entrada: foto, pastaSaida: dir, nome: 'x' }), /sem som/)
})

test('EXIF substituído não duplica chunk', () => {
  const r = converter({ entrada: foto, audio: som, pastaSaida: dir, nome: 'g' })
  const deNovo = carimbarExif(fs.readFileSync(r.webp), { 'sticker-pack-name': 'Outro' })
  assert.strictEqual(lerExif(deNovo)['sticker-pack-name'], 'Outro')
  assert.strictEqual((deNovo.toString('latin1').match(/EXIF/g) || []).length, 1)
})

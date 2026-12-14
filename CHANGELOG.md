# Changelog

## 0.1.0 — 2026-12-14
- Conversão de vídeo/GIF/foto + áudio para o par de arquivos da figurinha
  com som do WhatsApp: WebP 512x512 (animado quando a entrada é vídeo) e
  Ogg/Opus mono 48 kHz, cada um até ~950 KB, duração até 30 s.
- EXIF (tag 0x5741) com nome do pacote, autor, emojis e `sound-sha256`
  ligando a imagem ao som.
- Comando `--inspecionar` para conferir chunks, metadados e hash do som.
- Uso como biblioteca (`converter`, `inspecionar`) e testes automatizados.
- Envio via Baileys ainda não incluído (próximo passo).

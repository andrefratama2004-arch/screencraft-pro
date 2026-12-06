# ScreenCraft Pro

Aplikasi web **Perekam Layar, Webcam Bubble & Anotasi Live** bergaya *Screen Studio* yang berjalan **100% lokal di browser** tanpa install dan tanpa upload ke server.

## Fitur Utama
- **Rekam Layar + Audio Sistem & Mikrofon**: Tangkap jendela, tab browser, atau seluruh layar lengkap dengan mixing audio mikrofon & audio sistem melalui Web Audio API + level meter mic live.
- **Latar & Bingkai Studio**: 8 preset latar gradien modern (Aurora, Sunset, Ocean, Emerald, Berry, Obsidian, Clean Light, Full Layar), padding, sudut melengkung, bayangan 3D, resolusi 1080p/720p, dan 30/60 FPS.
- **Webcam Bubble Interaktif**: Pilih bentuk (Bulat, Kotak Rounded, 16:9), atur ukuran, mirror, bingkai putih, dan **seret langsung di kanvas** atau gunakan tombol posisi cepat.
- **Anotasi Live di Kanvas**: Pena, Stabilo (*highlighter*), Panah, dan Kotak sorotan dengan 5 pilihan warna, ketebalan garis, Undo (`Ctrl+Z`), dan bersihkan instan saat merekam.
- **Privasi & Keamanan Ketat**: Content Security Policy (`connect-src 'none'`), anti-XSS (tanpa `innerHTML`), serta otomatis mematikan kamera/mikrofon/layar dan membersihkan memori saat tab ditutup.

## Menjalankan Proyek
```bash
npm install
npm run build
```
Lalu buka melalui Laragon (`http://screencraft-pro.test` atau `http://localhost/screencraft-pro`).

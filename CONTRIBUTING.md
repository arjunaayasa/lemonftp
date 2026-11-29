# Panduan Kontribusi LemonFTP

Kontribusi kode, pengujian, pelaporan bug, dan perbaikan dokumentasi untuk LemonFTP diterima melalui pull request di repositori ini.

## Lisensi Kontribusi

Seluruh kontribusi terhadap LemonFTP berada di bawah lisensi **Mozilla Public License 2.0 (MPL-2.0)**. Dengan mengirimkan pull request, Anda menyatakan bahwa perubahan tersebut boleh didistribusikan di bawah MPL-2.0.

## Struktur Ruang Kerja

- `crates/lemon-vfs`: Trait `RemoteFileSystem`, tipe model entri, dan utilitas sistem berkas lokal.
- `crates/lemon-proto-sftp`: Logika SFTP, verifikasi `known_hosts`, dan penyensoran log.
- `crates/lemon-proto-ftp`: Parser `MLSD`/`LIST`, penyensoran perintah `PASS`, dan driver FTP/FTPS.
- `crates/lemon-transfer`: Mesin antrean berbasis SQLite dan kebijakan konflik berkas.
- `crates/lemon-vault`: Penyimpanan profil situs di SQLite dan abstraksi penyimpanan rahasia.
- `apps/desktop`: Aplikasi desktop Tauri v2 (`src-tauri/`) dan antarmuka React/TypeScript (`src/`).

## Standar Kode dan Antarmuka

1. Ikuti spesifikasi warna, kontras WCAG 2.x AA, tipografi, tata letak responsif, dan navigasi keyboard pada [DESIGN.md](DESIGN.md).
2. Pastikan setiap tombol, tab, input, dan dialog yang ditambahkan benar-benar berfungsi penuh. Jangan mengirimkan kontrol mati.
3. Jaga komentar kode tetap ringkas (1 sampai 2 baris) khusus untuk aturan protokol, asumsi konkurensi, atau batasan keamanan. Hindari komentar pemisah dekoratif atau narasi yang hanya mengulang kode.
4. Jangan menyimpan kata sandi atau kunci privat dalam teks biasa ke berkas konfigurasi, SQLite, maupun log protokol.

## Pemeriksaan Wajib Sebelum Pull Request

Jalankan seluruh perintah berikut dan pastikan semuanya lulus tanpa peringatan:

```bash
cargo fmt --all -- --check
cargo clippy --workspace --all-targets
cargo test --workspace
pnpm --dir apps/desktop run typecheck
pnpm --dir apps/desktop run test
pnpm --dir apps/desktop run build
```

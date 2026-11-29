# Peta Jalan Pengembangan LemonFTP

Dokumen ini merinci tahapan pengembangan **LemonFTP** dari kerangka repositori awal hingga rilis `v1.0.0` di bawah lisensi sumber terbuka **MPL-2.0**.

---

## Prinsip Rilis dan Gerbang Kualitas

1. Setiap fase hanya menampilkan kontrol antarmuka yang benar-benar berfungsi penuh. Fitur dari fase berikutnya tidak dimasukkan sebagai tombol kosong atau menu mati di rilis sebelumnya.
2. Sebelum satu fase dinyatakan selesai, seluruh pemeriksaan otomatis harus lulus:
   - Rust: `cargo test --workspace` dan `cargo clippy --workspace --all-targets` dengan peringatan diperlakukan sebagai galat melalui konfigurasi lint workspace.
   - Frontend: pemeriksaan tipe TypeScript (`pnpm typecheck`), linter, dan unit test.
3. Setiap rilis antarmuka wajib melewati audit Delivery Gate 4 blok `antislop` (Hard Gate, Purpose-Gate, Liveliness, Craftsmanship dan Quality Locks), termasuk verifikasi rasio kontras di tema terang dan gelap, reflow pada tiga rentang lebar jendela, navigasi keyboard penuh, serta catatan bukti uji klik setiap elemen interaktif.

---

## Fase 0: Fondasi Repositori, Lisensi MPL-2.0, dan Shell Aplikasi

**Cakupan**
- Inisialisasi repositori Git, berkas `LICENSE` (`MPL-2.0`), `README.md` (berisi deskripsi fitur nyata yang tersedia dan panduan build lokal), `CONTRIBUTING.md`, serta `.gitignore`.
- Pembuatan Cargo workspace (`crates/lemon-vfs`, `crates/lemon-proto-sftp`, `crates/lemon-proto-ftp`, `crates/lemon-transfer`, `crates/lemon-vault`, dan `apps/desktop/src-tauri`).
- Setup proyek Tauri v2 + React + TypeScript + Tailwind CSS di `apps/desktop`.
- Penerapan sistem token warna tema terang dan gelap dari `DESIGN.md`, tipografi sistem + monospace teknis, kursor pointer pada kontrol aktif, cincin fokus `:focus-visible`, dan tata letak shell Dual-Pane dengan reflow responsif.
- Workflow GitHub Actions CI untuk lint, uji otomatis, dan uji kompilasi pada runner Windows, Linux, dan macOS.

**Kriteria Selesai**
- Aplikasi desktop dapat dibangun dan dijalankan di Windows tanpa galat konsol.
- Pengalih tema `Terang / Gelap` bekerja penuh dan lulus cek kontras WCAG AA pada semua token.
- Seluruh crate workspace terkompilasi bersih dan lulus `cargo test` serta `cargo clippy`.

---

## Fase 1: MVP `v0.1.0` (Transfer Harian SFTP dan FTP/FTPS)

**Cakupan**
- Penjelajah berkas lokal: daftar drive Windows dan direktori akar Unix, navigasi breadcrumb/path, sortir kolom, filter nama cepat, buat folder, ubah nama (`F2`), dan hapus ke Recycle Bin/Trash dengan dialog konfirmasi.
- Quickconnect bar dan Site Manager: simpan, ubah, dan hapus profil server di SQLite dengan kredensial tersimpan di OS Keychain (`keyring`).
- Driver SFTP (`lemon-proto-sftp`): koneksi password dan kunci privat (`Ed25519`/`RSA`/`ECDSA`), dialog verifikasi fingerprint `known_hosts` saat host baru atau berubah, serta operasi direktori lengkap.
- Driver FTP dan FTPS (`lemon-proto-ftp`): FTP standar, Explicit FTPS (`AUTH TLS`), Implicit FTPS, mode Passive/Active, `MLSD` dengan fallback `LIST`, serta dukungan `REST` untuk resume.
- Mesin antrean transfer (`lemon-transfer`): unggah dan unduh berkas maupun folder rekursif lewat drag-and-drop maupun keyboard (`Enter`), worker paralel per situs, jeda, lanjutkan, batalkan, ulangi, persistensi antrean di SQLite, dan dialog kebijakan konflik berkas (`Overwrite`, `Overwrite if newer`, `Resume`, `Rename`, `Skip`).
- Panel Log Protokol real-time dengan penyensoran kredensial (`PASS [disembunyikan]`).
- State `empty`, `loading`, dan `error` yang informatif pada panel Lokal, panel Remote, Site Manager, dan Antrean Transfer.

**Kriteria Selesai**
- Uji integrasi otomatis terhadap server uji lokal (OpenSSH SFTP dan server FTP/FTPS) lulus untuk operasi direktori, transfer rekursif, resume file terputus, dan verifikasi `known_hosts`.
- Daftar ribuan berkas di panel Lokal dan Remote tetap mulus digulir melalui virtualisasi baris.
- Lulus penuh Delivery Gate `antislop` beserta bukti uji klik dan navigasi keyboard pada aplikasi berjalan.

---

## Fase 2: `v0.5.0` (Produktivitas dan Migrasi dari FileZilla)

**Cakupan**
- Multi-tab sesi server sehingga pengguna dapat terhubung ke beberapa server sekaligus dalam satu jendela.
- Bookmark direktori per profil situs dan mode *synchronized browsing* agar perpindahan subfolder di satu panel otomatis diikuti panel lawan.
- Fitur *Edit Remote File*: mengunduh berkas ke direktori sementara terbatas izin, membuka di editor lokal pilihan pengguna, memantau penyimpanan berkas, lalu mengunggah balik ke server sesuai preferensi konfirmasi atau otomatis.
- Importer `sitemanager.xml` milik FileZilla yang langsung memindahkan kata sandi ke OS Keychain, ditambah fitur ekspor/impor vault profil terenkripsi (`Argon2id` + `XChaCha20-Poly1305`).
- Aturan filter pengecualian pola nama berkas (seperti `.git`, `node_modules`, `.DS_Store`) saat menyalin folder.
- Dialog ubah izin berkas (`chmod` simbolik dan oktal) serta pembatas kecepatan unggah dan unduh per sesi.

**Kriteria Selesai**
- Pengujian impor berkas `sitemanager.xml` memastikan profil masuk ke SQLite dan seluruh kata sandi berpindah ke OS Keychain tanpa jejak plaintext.
- Pengujian fitur *Edit Remote File* membuktikan perubahan berulang terdeteksi andal dan berkas sementara dibersihkan saat sesi ditutup.

---

## Fase 3: `v1.0.0` (Terminal SSH, Sinkronisasi Direktori, dan Cloud Storage)

**Cakupan**
- Panel SSH Terminal terintegrasi (`russh` PTY + `xterm.js`) untuk sesi SFTP dengan opsi sinkronisasi direktori aktif saat pengguna berpindah folder di panel Remote.
- Perbandingan direktori Lokal dan Remote berdasarkan keberadaan berkas, ukuran, dan waktu ubah, dengan penandaan teks + visual yang dapat dibaca tanpa bergantung pada warna saja.
- Driver protokol tambahan di atas trait `RemoteFileSystem` untuk penyimpanan objek S3-compatible (AWS S3, Cloudflare R2, MinIO) dan WebDAV.
- Paket rilis resmi bertanda tangan digital dan distribusi melalui WinGet, Scoop, Homebrew, Flatpak, dan AppImage.

**Kriteria Selesai**
- Audit keamanan menyeluruh untuk penyimpanan kunci, verifikasi sertifikat TLS/SSH, dan izin Tauri capabilities.
- Target uji beban direktori besar (50.000+ entri) dan antrean ratusan berkas terukur langsung pada build rilis dan didokumentasikan hasilnya.
- Paket instalasi terverifikasi dapat dipasang bersih di Windows, macOS, dan Linux.

---

## Ruang Lingkup yang Sengaja Ditunda dari MVP (`Non-Goals v0.1.0`)

- Aplikasi server FTP/SFTP: LemonFTP dirancang khusus sebagai aplikasi *client*, bukan pengganti FileZilla Server.
- Sinkronisasi cloud profil terpusat oleh pihak ketiga: seluruh profil dan kredensial tetap berada di perangkat pengguna, dengan pemindahan antar perangkat melalui berkas vault terenkripsi milik pengguna sendiri.
- Terminal SSH bawaan, perbandingan diff direktori, S3-compatible, dan WebDAV: ditunda hingga Fase 3 agar `v0.1.0` selesai rapi dan seluruh tombol yang tampil pada MVP berfungsi nyata.

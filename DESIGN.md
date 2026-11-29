# Arah Desain LemonFTP

## Identitas Produk dan Design Read

- Nama produk: `LemonFTP`
- Jenis aplikasi: Klien transfer file desktop lintas sistem operasi (SFTP, FTP, FTPS) berlisensi sumber terbuka MPL-2.0.
- Tanda merek tahap awal: Wordmark teks `LemonFTP` memakai tipografi antarmuka tebal (`font-weight: 600`) tanpa ikon logo gambar sampai aset resmi ditetapkan.
- Tema bawaan saat pertama dibuka: **Gelap (Dark default)** sesuai karakter workstation pengembang modern, disertai pengalih penuh ke tema Terang (Light) yang bekerja setara pada seluruh komponen.
- Design Read: `Modern desktop file transfer workstation inspired by Antigravity layered surfaces with LemonFTP citrus-neutral identity, dial ENERGY 2 / RHYTHM 2 / MOTION 2.`

### Tiga Dial

| Dial | Nilai | Karakter |
| :--- | :---: | :--- |
| `ENERGY` | `2` | Workstation modern berlapis dengan hirarki permukaan jelas (shell obsidian, sidebar terangkat, panel kerja utama, dialog kaca tipis terukur), bukan tampilan kaku atau berlebihan. |
| `RHYTHM` | `2` | Struktur utama konsisten antar panel direktori, dengan jeda ritme terarah pada sidebar situs, bilah tab sesi, inspektor kanan, dan Command Palette (`Ctrl+K`). |
| `MOTION` | `2` | Transisi kurva halus `cubic-bezier(0.22, 1, 0.36, 1)` berdurasi `160ms` sampai `220ms` untuk kemunculan Command Palette dan modal, lipat/buka sidebar, pergantian tab, laci bawah, dropzone drag-and-drop, serta batang progres transfer aktif. Berhenti penuh saat `prefers-reduced-motion: reduce`, tanpa animasi loop saat diam. |

### Pengungkit Karakter Visual

- Titik fokus utama: Panel file Dual-Pane (atau Single-Pane saat fokus satu sisi) mendominasi ruang kerja utama, diapit sidebar navigasi yang bisa dilipat di kiri dan panel inspektor/preview berkas opsional di kanan.
- Satu aksen disengaja: Kuning lemon (`#FACC15` di tema gelap, `#EAB308` di tema terang) dipakai terukur pada tombol aksi utama (`Hubungkan`), garis indikator tab/panel aktif (`2px`), sorotan dropzone drag-and-drop, cincin fokus Command Palette, dan batang progres transfer berjalan.
- Aksen kaca tipis terbatas (batas dosis R-10): Efek `backdrop-filter: blur(14px)` hanya dipakai pada maksimal dua permukaan overlay (Command Palette `Ctrl+K` dan dialog modal aktif), sementara seluruh panel kerja tetap padat agar teks ribuan berkas tajam.
- Aksen sorotan fokus terbatas (batas dosis R-13): Bayangan sorot lembut (`0 0 0 3px rgba(250, 204, 21, 0.16)`) hanya muncul pada Command Palette atau tombol aksi utama saat fokus, tidak pada kartu, baris, atau ikon lain.
- Motif identitas berulang: Angka tabular (`font-variant-numeric: tabular-nums`) pada ukuran byte, tanggal ubah, izin oktal, port, persentase, dan kecepatan transfer, dipadukan breadcrumb path yang bisa diklik dan penanda aktif `2px` kuning lemon.

---

## Palet Warna Berlapis dan Verifikasi Kontras WCAG 2.x AA

Seluruh pasangan teks dan kontrol interaktif di bawah ini telah dihitung dengan rumus kontras WCAG 2.x. Warna status (`connected`, `error`, `diff`) hanya muncul untuk status sistem nyata dan selalu berpasangan dengan teks atau bentuk ikon.

### Tema Gelap (Dark Default)

| Token | Nilai Hex | Pasangan Penggunaan | Rasio Kontras WCAG 2.x |
| :--- | :--- | :--- | :--- |
| `--bg-shell` | `#0C0D10` | Latar rangka terluar header, tab bar, dan status bar | Lapisan 0 (Dasar) |
| `--bg-sidebar` | `#13151A` | Latar sidebar navigasi, toolbar panel, dan header laci | Lapisan 1 (Navigasi) |
| `--bg-surface` | `#181B21` | Permukaan utama tabel berkas, inspektor, input, dan dialog | Lapisan 2 (Kerja) |
| `--bg-row-hover` | `#21252E` | Latar baris tabel dan tombol saat hover | Lapisan 3 (Interaksi) |
| `--bg-row-selected` | `#2B2714` | Baris terpilih dengan teks `#F0F2F5` / `#B5BCC7` dan tepi `#FACC15` | `13.35:1` / `7.83:1` (Lulus AA) |
| `--text-primary` | `#F0F2F5` | Teks utama di atas `#0C0D10` / `#13151A` / `#181B21` | `17.33:1` / `16.28:1` / `15.38:1` (Lulus AA) |
| `--text-secondary` | `#9CA3AF` | Metadata dan label di atas `#0C0D10` / `#13151A` / `#181B21` | `7.65:1` / `7.19:1` / `6.79:1` (Lulus AA) |
| `--text-secondary-hover` | `#A8B0BC` | Metadata pada baris hover `#21252E` | `7.01:1` (Lulus AA) |
| `--accent-fill` | `#FACC15` | Tombol `Hubungkan` dan progres aktif dengan teks gelap `#0C0D10` | `12.69:1` (Lulus AA) |
| `--accent-text` / `--focus-ring` | `#FACC15` | Teks aksen aktif dan cincin fokus `2px` di atas `#181B21` / `#13151A` | `11.26:1` / `11.93:1` (Lulus AA) |
| `--border-control` | `#6E7685` | Garis tepi input, select, dan tombol sekunder di atas `#181B21` | `3.77:1` (Lulus >= 3:1) |
| `--border-subtle` | `#252A34` | Garis pemisah struktural pasif antar lapisan | Struktural pasif |
| `--status-connected` | `#4ADE80` | Status terhubung di atas `#181B21` | `9.90:1` (Lulus AA) |
| `--status-error` | `#FB7185` | Status galat koneksi/transfer di atas `#181B21` | `6.41:1` (Lulus AA) |
| `--status-diff` | `#60A5FA` | Penanda berkas hanya di satu sisi / ukuran berbeda di atas `#181B21` | `6.78:1` (Lulus AA) |

### Tema Terang (Light)

| Token | Nilai Hex | Pasangan Penggunaan | Rasio Kontras WCAG 2.x |
| :--- | :--- | :--- | :--- |
| `--bg-shell` | `#F2F3F6` | Latar rangka terluar header, tab bar, dan status bar | Lapisan 0 (Dasar) |
| `--bg-sidebar` | `#F8F9FB` | Latar sidebar navigasi, toolbar panel, dan header laci | Lapisan 1 (Navigasi) |
| `--bg-surface` | `#FFFFFF` | Permukaan utama tabel berkas, inspektor, input, dan dialog | Lapisan 2 (Kerja) |
| `--bg-row-hover` | `#ECEEF3` | Latar baris tabel dan tombol saat hover | Lapisan 3 (Interaksi) |
| `--bg-row-selected` | `#FEF08A` | Baris terpilih dengan teks `#111318` | `15.97:1` (Lulus AA) |
| `--text-primary` | `#111318` | Teks utama di atas `#F2F3F6` / `#F8F9FB` / `#FFFFFF` | `16.75:1` / `17.64:1` / `18.58:1` (Lulus AA) |
| `--text-secondary` | `#4B5260` | Metadata di atas `#F2F3F6` / `#FFFFFF` / `#ECEEF3` | `7.08:1` / `7.85:1` / `6.76:1` (Lulus AA) |
| `--accent-fill` | `#EAB308` | Tombol `Hubungkan` dan progres aktif dengan teks gelap `#111318` | `9.69:1` (Lulus AA) |
| `--accent-text` | `#714E00` | Teks aksen dan breadcrumb aktif di atas `#FFFFFF` | `7.52:1` (Lulus AA) |
| `--focus-ring` | `#9A6700` | Cincin fokus `2px` di atas `#FFFFFF` | `4.87:1` (Lulus >= 3:1) |
| `--border-control` | `#6B7280` | Garis tepi input dan tombol sekunder di atas `#FFFFFF` | `4.83:1` (Lulus >= 3:1) |
| `--border-subtle` | `#DCE0E7` | Garis pemisah struktural pasif antar lapisan | Struktural pasif |
| `--status-connected` | `#166534` | Status terhubung di atas `#FFFFFF` | `7.13:1` (Lulus AA) |
| `--status-error` | `#BE123C` | Status galat di atas `#FFFFFF` | `6.29:1` (Lulus AA) |
| `--status-diff` | `#1D4ED8` | Penanda diff direktori di atas `#FFFFFF` | `6.70:1` (Lulus AA) |

---

## Tipografi, Radius, dan Elevasi

- Font UI utama: `"Segoe UI Variable", "Segoe UI", -apple-system, BlinkMacSystemFont, "Ubuntu", "Cantarell", system-ui, sans-serif`.
- Font monospace teknis: `"Cascadia Mono", "SF Mono", "JetBrains Mono", "Consolas", monospace` untuk path direktori, izin `rwx`/oktal, fingerprint `SHA256`, log protokol, preview kode sumber, dan konsol perintah.
- Hirarki radius sudut (bervariasi sesuai peran, bukan kapsul seragam):
  - Kontrol rapat (`btn`, `input`, `select`, baris tabel terpilih): `6px`.
  - Panel kerja, tab sesi, dan kartu preview: `8px`.
  - Overlay melayang (Command Palette dan modal dialog): `12px`.
- Elevasi bayangan hanya pada overlay melayang (Command Palette dan dialog modal) untuk memisahkan lapisan aksi dari ruang kerja berlapis di belakangnya.

---

## Arsitektur Layar dan Reflow Responsif

### Desktop Lebar (`>= 1024px`)

1. **Header & Session Tab Bar**: Wordmark `LemonFTP`, tombol lipat/buka Sidebar (`aria-expanded`), daftar tab sesi aktif + tombol `+ Tab`, tombol Command Palette (`Ctrl+K`), tombol toggle mode `Dual-Pane / Single-Pane`, tombol `Bandingkan` (Diff), tombol `Inspektor`, dan pengalih tema `Gelap / Terang`.
2. **Bilah Quickconnect**: Input `Protokol`, `Host`, `Port`, `Pengguna`, `Kata Sandi`, dan tombol `Hubungkan`.
3. **Ruang Kerja 3 Zona**:
   - **Sidebar Kiri (collapsible, `244px` terbuka / `52px` ikon-saja)**: Terbagi atas grup `Situs Tersimpan`, `Bookmark Cepat`, `Filter Ignore`, dan `Batas Bandwidth`, ditambah aksi `Site Manager` dan `Import FileZilla`.
   - **Area Tengah (Dual-Pane atau Single-Pane)**: Panel Lokal dan Panel Server Remote dengan breadcrumb path klik-langsung, drag-and-drop visual antar panel, penanda diff direktori, dan tombol aksi file (`Unggah`/`Unduh`, `Chmod`, `Folder Baru`, `Ubah Nama`, `Hapus`).
   - **Inspektor Kanan (opsional, `280px`)**: Metadata berkas terpilih, izin oktal/simbolik, serta pratinjau teks UTF-8 langsung untuk berkas teks/kode.
4. **Dock Bawah (collapsible)**: Tiga tab ARIA: `Antrean Transfer`, `Log Protokol`, dan `Konsol Perintah`.

### Lebar Menengah (`640px` sampai `1023px`)

- Sidebar berpindah menjadi laci geser overlay (`Escape` menutup dan mengembalikan fokus ke pemicu `Menu`).
- Bilah Quickconnect terlipat di balik tombol `Koneksi` (`aria-expanded`).
- Panel Lokal dan Server Remote beralih ke tab penuh (`Lokal` | `Server Remote`) agar seluruh kolom tetap terbaca tanpa bertabrakan.

### Lebar Sempit (`< 640px`)

- Satu panel aktif penuh, kolom metadata berkas bertumpuk rapi setinggi `62px` per baris di bawah nama berkas.
- Seluruh kontrol sentuh (tombol, tab, tombol sortir, input) memiliki area minimal `44x44px` dengan jarak minimal `8px`, tanpa scroll horizontal halaman.

---

## Catatan Alasan Keputusan Desain (R-31)

| Keputusan | Alasan Satu Baris |
| :--- | :--- |
| Tema gelap obsidian berlapis sebagai default (`#0C0D10` -> `#13151A` -> `#181B21`) | Mengurangi silau layar saat pemakaian lama dan memisahkan hirarki sidebar, tabel berkas, serta dock tanpa border tebal. |
| Dial `ENERGY 2 / RHYTHM 2 / MOTION 2` | Memberi umpan balik transisi halus saat membuka Command Palette, melipat sidebar, dan memantau progres transfer tanpa animasi liar yang mengganggu fokus. |
| Efek kaca tipis hanya pada Command Palette dan dialog modal | Mematuhi batas dosis R-10 (maksimal 2 elemen) sambil memberi konteks spasial bahwa overlay berada di atas sesi transfer aktif. |
| Sidebar terkelompok dengan mode ikon-saja dan laci mobile | Memberi akses satu klik ke situs tersimpan, bookmark, filter ignore, dan limiter bandwidth sambil tetap menjaga ruang tabel file saat dilipat. |
| Breadcrumb klik-langsung plus input path yang bisa disunting | Mempercepat lompat beberapa level direktori dibanding klik `Naik` berulang, sekaligus tetap mendukung tempel path panjang. |
| Penanda diff direktori memakai teks badge + warna kontras AA | Memastikan perbedaan berkas lokal vs remote terbaca jelas oleh pengguna buta warna maupun mode kontras tinggi. |

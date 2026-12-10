# ARMath Lab

Aplikasi web pembelajaran matematika interaktif berbasis **Augmented Reality (AR)** kamera langsung (*WebRTC Live Camera*) dan **3D Prosedural** untuk siswa **SMP Kelas VIII**, mencakup materi **Geometri 7 Bangun Ruang** (Kubus, Balok, Prisma Segitiga, Limas Segi Empat, Tabung, Kerucut, dan Bola) serta **Aljabar 3D** (Timbangan Ekuivalensi PLSV, Ubin Aljabar Zero Pairs, dan Partisi Spasial Faktorisasi).

## Akses Online
- **Aplikasi Utama (Kamera AR & Kuis):** [https://abangbunglon.github.io/armath-lab/](https://abangbunglon.github.io/armath-lab/)
- **Lembar 9 Kartu Marker A4 & Layar Penuh:** [https://abangbunglon.github.io/armath-lab/markers.html](https://abangbunglon.github.io/armath-lab/markers.html)

## Urutan Kurikulum & 9 Kartu Marker
| No | Kode | Kategori | Materi |
|---|---|---|---|
| 1 | `MK-GEO-01` | Geometri (Sisi Datar) | Kubus |
| 2 | `MK-GEO-02` | Geometri (Sisi Datar) | Balok |
| 3 | `MK-GEO-03` | Geometri (Sisi Datar) | Prisma Segitiga |
| 4 | `MK-GEO-04` | Geometri (Sisi Datar) | Limas Segi Empat |
| 5 | `MK-GEO-05` | Geometri (Sisi Lengkung) | Tabung |
| 6 | `MK-GEO-06` | Geometri (Sisi Lengkung) | Kerucut |
| 7 | `MK-GEO-07` | Geometri (Sisi Lengkung) | Bola |
| 8 | `MK-ALG-01` | Aljabar | Timbangan Ekuivalensi PLSV 3D ($ax + b = c$) |
| 9 | `MK-ALG-02` | Aljabar | Ubin Aljabar Zero Pairs & Partisi Spasial $(x+a)(x+b)$ |

## Fitur Utama
- **Dua Mode AR Terpisah (`📷 Mode Kartu Marker` & `🌐 Mode Tanpa Marker / Markerless`):**
  - **Mode Kartu Marker:** Menyalakan kamera belakang/depan secara langsung (*WebRTC Live Camera*) untuk memindai 9 kartu marker kotak hitam 7×7, lengkap dengan penjangkaran objek 3D, toleransi guncangan 2,5 detik, dan tombol **📌 Kunci di Layar**.
  - **Mode Tanpa Marker (Markerless):** Menampilkan seluruh 9 objek 3D langsung di atas feed kamera (atau ruang 3D studio saat tanpa kamera) tanpa perlu mencetak/menyiapkan kartu marker, dilengkapi jangkar cincin permukaan holografis, pemilih cepat 9 objek, dan tombol **🎯 Pindah Titik** untuk meletakkan objek di area meja.
- **Unit 1 • 7 Bangun Ruang Full 3D (Geometri):** Mode *Solid*, *Transparan*, *Kerangka*, *Sorot Unsur*, slider pembuka **Jaring-Jaring** real-time, putar 360°, cubit/scroll zoom, serta kalkulasi otomatis Luas Permukaan ($L$) dan Volume ($V$).
- **Unit 2 • Laboratorium Aljabar 3D:**
  - **Timbangan Ekuivalensi PLSV 3D (`MK-ALG-01`):** Neraca 3D berpegas dengan busur penunjuk keseimbangan, papan label dinamis kedua ruas, dan slider **Uji Nilai $x$** real-time selain penyelesaian bertahap $ax + b = c$.
  - **Ubin Aljabar & Partisi Spasial 3D (`MK-ALG-02`):** Dual-mode interaktif meliputi mode **Ubin Zero Pairs** (zona $x^2, x, 1$ dengan busur penanda pasangan nol) dan mode **Partisi Spasial $(x+a)(x+b)$** dengan slider variabel $x$ dan pembuka partisi 3D $x^2 + ax + bx + ab$.
- **Lembar Cetak Kartu Marker (`markers.html`):** Menyediakan tata letak cetak **A4 (3×3)** siap simpan PDF, unduh kartu **PNG**, serta **Mode Layar Penuh** untuk dipindai langsung dari layar laptop/ponsel kedua.
- **Aplikasi Web Siap Instal (PWA / Chrome WebAPK):** Dapat diunduh langsung melalui tab **Profil → Download Aplikasi Web (Chrome)** tanpa file `.apk`, tampil layar penuh dan tetap berfungsi offline berkat `manifest.webmanifest` dan Service Worker (`sw.js`).
- **Server Kelas Online & Penyimpanan Akun (STB Armbian):** Backend Node.js + SQLite + WebSocket ([server/server.js](server/server.js)) untuk registrasi/login Siswa & Guru, penyimpanan progres/XP/nilai kuis permanen, serta sinkronisasi AR Classroom 3D secara *real-time*.
- **Katalog Materi, Kelas & Kuis Interaktif:** 9 modul pembelajaran, 10 soal kuis (pilihan ganda & sentuh unsur 3D), sistem XP, level, misi harian, serta tema *Sistem*, *Terang*, dan *Gelap*.

# KenMus MaMa — Backend SQLite / TypeScript

Paket gabungan menyertakan Flutter pengiriman dan website admin yang menggunakan API ini. Endpoint pickup lama tetap tersedia selama transisi. SQLite yang sudah ada dipertahankan; tabel delivery_orders, payment_proofs, shipping_settings ditambahkan otomatis saat server berjalan. Jangan hapus folder data.

## Pasang pembaruan di Windows

1. Matikan backend dengan Ctrl+C.
2. Salin folder backend lama sebagai cadangan (termasuk data). Lakukan saat backend mati agar SQLite dan berkas WAL konsisten.
3. Salin isi folder backend paket ini ke folder backend proyek lama. Timpa file kode yang sama; jangan hapus folder data. Paket tidak berisi data pelanggan maupun akun admin bawaan.
4. Buka PowerShell di backend:

```powershell
npm ci
npm run build
npm test
npm run dev
```

Node.js 24 atau lebih baru diperlukan. Database dibuat/dibuka otomatis di backend/data/umkm.sqlite. Gunakan `npm run admin` hanya jika belum punya akun admin. Login admin lama tetap berlaku.

Cek: http://127.0.0.1:4000/api/health harus mengembalikan {"ok":true}.

## Tes Flutter di Chrome

Tetapkan port Flutter agar origin tetap. Terminal backend (hentikan proses sebelumnya):

```powershell
$env:WEB_ORIGINS="http://localhost:3000,http://127.0.0.1:3000,http://localhost:5173,http://127.0.0.1:5173"
npm run dev
```

Terminal frontend:

```powershell
flutter run -d chrome --web-port 5173 --dart-define=API_URL=http://127.0.0.1:4000/api
```

Checkout Flutter memakai pengiriman. Pesanan pickup lama masih tersedia sebagai riwayat.

## Akun dan akses

POST /api/auth/register: {name,email,password,client:"mobile"}. Pendaftaran selalu customer.
POST /api/auth/login: {email,password,client:"mobile"} mengembalikan token. Kirim `Authorization: Bearer TOKEN` pada permintaan Flutter.
POST /api/auth/admin/login: {email,password} hanya menerima akun admin dan memasang cookie HttpOnly.
GET /api/auth/me dan POST /api/auth/logout tetap tersedia.
Endpoint /api/admin/* memeriksa role di server. Endpoint delivery pelanggan memeriksa pemilik pesanan. Label client bukan bukti identitas perangkat; layar web Next.js sekarang khusus admin. Generic login lama dipertahankan agar klien lama tidak terputus.

## Alur pesanan antar

1. Pelanggan POST /api/delivery-orders. Harga produk selalu dari database, bukan body pelanggan. Status awaiting_quote; total belum final.
2. Admin membaca GET /api/admin/delivery-orders, mengecek jarak dan harga kurir eksternal secara manual, lalu POST /api/admin/delivery-orders/:id/quote.
3. Pelanggan membaca GET /api/delivery-orders, melihat total/quote_version, lalu POST /api/delivery-orders/:id/confirm dengan quoteVersion terbaru. Versi usang ditolak agar pelanggan tidak menyetujui harga lama.
4. Transfer: awaiting_payment -> unggah bukti -> payment_review -> admin verifikasi -> confirmed. Bukti ditolak kembali ke awaiting_payment untuk unggah ulang.
5. COD: setelah konfirmasi langsung confirmed. Admin harus memastikan pengaturan kurir mendukung penerimaan DAN penyetoran pembayaran ke toko.
6. Admin memperbarui confirmed -> preparing -> shipped -> completed. shipped memerlukan tracking/referensi pemesanan. completed untuk COD memerlukan codReceived=true, artinya dana sudah diterima toko.

ID pengiriman berupa integer, terpisah dari kode KM-xxx pesanan pickup lama.

Contoh body pembuatan pesanan:

```json
{
  "recipient":"Rani",
  "phone":"081234567890",
  "address":"Jl. Mawar No. 1, detail kelurahan dan patokan",
  "productId":"pouch-250",
  "quantity":2,
  "paymentMethod":"transfer",
  "requestKey":"checkout-unik-000001"
}
```

requestKey 16–80 karakter huruf/angka/tanda hubung, baru untuk setiap checkout. Retry dengan isi sama menggunakan key sama; isi berbeda dengan key sama ditolak. Total dan harga klien diabaikan. Nama produk/harga disimpan sebagai snapshot agar edit katalog tidak mengubah pesanan lama.

## Rumus ongkir dan tarif contoh

GET/PUT /api/admin/shipping-settings. Contoh body PUT:

```json
{"base":5000,"per_km":2000,"service":1000,"discount_type":"fixed","discount_value":2000}
```

Semua tarif contoh, bukan tarif bisnis yang sudah disetujui. Default diskon 0. discount_type dapat fixed atau percent (0–100).

- Estimasi kurir = pembulatan(base + distanceKm × per_km).
- Estimasi ongkir = max(0, estimasi kurir + service − diskon yang berlaku).
- Saat admin mengetahui tarif aktual aplikasi eksternal, courierCost menggantikan estimasi kurir.
- Ongkir final = max(0, courierCost + service − diskon).
- Diskon persen dihitung atas courierCost + service; pembulatan rupiah terdekat. Diskon nominal dibatasi sebesar ongkir kotor, sehingga hasil tidak negatif.
- Total bayar = quantity × harga produk database + ongkir final.
- quote_json menyimpan tarif, estimasi kurir, tarif aktual, layanan, diskon dan hasil; perubahan pengaturan tidak mengubah penawaran terdahulu.

Contoh: 6 km, base 5000, per_km 2000 -> estimasi kurir 17000. Tarif aktual 17000 + layanan 1000 − diskon 2000 = ongkir 16000.

Body POST /api/admin/delivery-orders/1/quote:

```json
{"distanceKm":6,"courierCost":17000,"courier":"Nama layanan yang dipesan manual","codSupported":false}
```

Jarak manual 0–100 km, belum memakai peta/API. Untuk pesanan COD, codSupported wajib true setelah admin memastikannya. Penawaran bisa direvisi sebelum pelanggan menyetujui; setiap revisi menaikkan quote_version. Setelah disetujui tarif terkunci.

Body POST /api/delivery-orders/1/confirm:

```json
{"quoteVersion":1}
```

## Bukti transfer

POST /api/delivery-orders/:id/payment-proof:

```json
{"mime":"image/png","base64":"ISI_BASE64_GAMBAR_TANPA_PREFIX_DATA_URL"}
```

PNG/JPEG maksimum 2 MB; diperiksa ukuran dan signature. Bukti disimpan sebagai BLOB SQLite, tidak dibuka melalui URL publik. Admin mengambil gambar lewat GET /api/admin/delivery-orders/:id/payment-proof.

POST /api/admin/delivery-orders/:id/verify-payment: {"approved":true} atau false. Admin harus memeriksa mutasi rekening; gambar saja bukan bukti otomatis uang sudah masuk. Tidak ada payment gateway otomatis. Rekening tujuan diisi di web admin Pengaturan, atau PUT /api/admin/payment-settings dengan bank, account (5–40 angka), holder. Pelanggan membaca GET /api/payment-settings; rekening kosong memunculkan configured=false.

## Update status

POST /api/admin/delivery-orders/:id/status:
- {"status":"preparing"}
- {"status":"shipped","tracking":"Referensi dari aplikasi kurir"}
- {"status":"completed","codReceived":true} untuk COD; codReceived tidak diperlukan pada transfer.

## Katalog

GET /api/products tetap publik.
POST /api/admin/products: {"id":"pouch-500","name":"Pouch 500 g","price":80000}.
PATCH /api/admin/products/:id: {"name":"Pouch 250 g","price":42000}.
Harga contoh perlu diganti. Belum ada stok, foto produk, penghapusan produk, keranjang multi-item, pembatalan/refund, dan pelacakan kurir otomatis dalam paket ini. Checkout tetap satu varian dengan jumlah 1–20 sesuai struktur klien sebelumnya.

## Menjalankan hasil build

```powershell
npm run build
npm start
```

DB_PATH opsional untuk lokasi absolut SQLite; HOST dan PORT juga bisa diset melalui environment PowerShell. Default HOST 127.0.0.1, PORT 4000. Tidak membaca file .env otomatis. Hosting perlu volume persisten dan backup SQLite; jangan menyimpan database di folder sementara. Untuk akses jaringan gunakan HOST=0.0.0.0 dengan konfigurasi jaringan/HTTPS yang sesuai. Tidak ada deployment hosting dalam paket ini.

## Verifikasi yang disertakan

npm test: autentikasi, sesi setelah restart, hak akses, kompatibilitas pickup lama, harga server, idempotensi, kepemilikan delivery, CORS, revisi quote, transfer ditolak/diterima, gambar privat, urutan status, COD dan snapshot harga.

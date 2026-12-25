import type en from './db.en'

export default {
  db: {
    unnamed: 'Sebagian database tampil dengan potongan id karena Orbit belum tahu namanya.', nameThem: 'Beri nama', lead: 'Kesehatan dan pemakaian semua database. Hanya nama dan angka: Orbit tidak menampilkan baris dan tidak punya konsol SQL. Backup menyalin baris ke Turso milikmu.',
    none: 'Belum ada database.', provider: { cloudflare: 'Cloudflare', turso: 'Turso', custom: 'Lainnya' }, kind: { d1: 'D1', r2: 'Bucket R2', do: 'Durable Object', libsql: 'libSQL', turso: 'libSQL' },
    name: 'Database', usedBy: 'Dipakai oleh', size: 'Ukuran', reads: 'Baca hari ini', writes: 'Tulis hari ini', requests: 'Permintaan', trend: '14 hari', health: 'Kondisi', last: 'Data terakhir',
    healthy: 'Sehat', noData: 'Belum ada angka', unused: 'Tidak dipakai?', hidden: 'Tersembunyi', showHidden: 'Tampilkan yang tersembunyi',
    filter: 'Penyedia', all: 'Semua', sort: 'Urutkan', sortName: 'Nama', sortReads: 'Baca', sortWrites: 'Tulis', sortSize: 'Ukuran',
    totals: '{{provider}}: {{count}} database, {{size}}', allowances: 'Jatah paket',
    metric: { 'd1.rowsRead': 'Baris D1 dibaca', 'd1.rowsWritten': 'Baris D1 ditulis', 'd1.bytes': 'Penyimpanan D1', 'r2.classA': 'R2 kelas A', 'r2.classB': 'R2 kelas B', 'r2.bytes': 'Penyimpanan R2', 'do.requests': 'Permintaan DO', 'do.rowsRead': 'Baris DO dibaca', 'do.rowsWritten': 'Baris DO ditulis', 'do.bytes': 'Penyimpanan DO', rowsRead: 'Baris Turso dibaca', rowsWritten: 'Baris Turso ditulis', bytes: 'Penyimpanan Turso' },
    per: { day: 'hari ini', month: 'bulan ini', total: 'sekarang' },
    problem: {
      db_blocked_reads: 'Turso memblokir baca', db_blocked_writes: 'Turso memblokir tulis', db_error: 'Cek gagal: {{error}}', db_spike_reads: 'Baca {{times}}× dari biasanya', db_spike_writes: 'Tulis {{times}}× dari biasanya',
      db_unprotected: 'Proteksi hapus mati', db_unused: 'Tidak ada baca atau tulis selama 30 hari', db_full_soon: 'Penuh sekitar {{days}} hari lagi dengan laju ini',
    },
    setup: { turso: 'Untuk Turso dan backup, set secret Worker ORBIT_TURSO_TOKEN dan ORBIT_TURSO_ORG.', cloudflare: 'Untuk Cloudflare, set ORBIT_CF_ANALYTICS_TOKEN dan ORBIT_CF_ACCOUNT_ID.' },
    group: 'Database: {{count}} · {{size}}',
    add: {
      title: 'Tambah database', d1: 'Cloudflare D1', other: 'Lainnya (libSQL)', added: 'Database ditambahkan',
      d1Note: 'Passkey akan diminta. Dengan token, Orbit bisa melihat daftar tabel dan mem-backup database ini.', databaseId: 'Database ID', account: 'Account ID', accountOptional: 'Account ID (kosongkan untuk akun ini)', apiToken: 'API token', apiTokenNote: 'Token Cloudflare dengan izin D1 Read pada akun. Disimpan terenkripsi dan tidak pernah ditampilkan lagi.',
      namesNote: 'Atau cukup beri nama database yang sudah muncul: tempel hasil npx wrangler d1 list.', paste: 'Hasil wrangler d1 list', save: 'Simpan nama', named: 'Dinamai',
      customNote: 'Passkey akan diminta. Orbit hanya menjalankan perintah ini tiap 15 menit, dan menghitung baris saat tabel dibuka:', tokenNote: 'Pakai token baca saja jika ada: token penuh bisa membaca baris, walau Orbit tidak pernah memintanya. Disimpan terenkripsi dan tidak pernah ditampilkan lagi.',
      name: 'Nama', url: 'Alamat (libsql:// atau https://)', token: 'Token database', test: 'Tes lalu tambah', vault: 'Set dulu secret Worker ORBIT_VAULT_KEY. Token hanya disimpan terenkripsi.',
    },
    tables: { show: 'Tabel', title: 'Tabel di {{name}}', none: 'Tidak ada tabel.', counted: 'Baris dihitung {{date}}', atBackup: 'Jumlah baris saat backup, {{date}}' },
    backup: {
      title: 'Backup', every: 'Tiap 3 hari pukul 00.00 waktu Jakarta, masing-masing ke database Turso baru. Tidak ada yang dihapus otomatis.', next: 'Berikutnya: {{date}}', none: 'Belum ada backup.', of: 'Backup dari {{name}}',
      now: 'Backup sekarang', nowTitle: 'Backup {{name}} sekarang?', nowText: 'Membuat database Turso baru dan menyalin semua tabel ke sana. Email akun kantor tidak ikut.', started: 'Backup dimulai',
      running: 'Berjalan', ok: 'Terbaca, jumlah baris cocok', unreadable: 'Tidak terbaca, atau jumlah baris berbeda', failed: 'Gagal: {{error}}', deleted: 'Dihapus',
      how: { schedule: 'terjadwal', manual: 'manual' }, counts: '{{tables}} tabel, {{rows}} baris', checked: 'dicek {{age}}',
      delete: 'Hapus', deleteTitle: 'Hapus {{name}}?', deleteText: 'Database Turso ini dihapus permanen. Database sumber tidak disentuh.', removed: 'Backup dihapus', all: 'Tampilkan semua', fewer: 'Tampilkan sedikit',
    },
    move: {
      title: 'Pindah D1 ke Turso', note: 'Berdasarkan pemakaian 7 hari penuh terakhir dan kedua paket gratis.',
      advice: { stay: 'Belum perlu pindah', consider: 'Layak dipertimbangkan', neither: 'Kedua paket gratis tidak cukup' },
      why: { stay: 'Batas D1 paling ketat, {{limit}}, baru {{pct}}.', consider: '{{limit}} D1 sudah {{pct}} dari batas gratis, dan pemakaian yang sama muat di Turso.', neither: '{{limit}} D1 sudah {{pct}}, dan Turso juga akan sempit. Lihat paket berbayar.' },
      cost: 'Pindah juga berarti mengubah cara Orbit mengakses database, ada lompatan jaringan dari Worker ke Turso, dan point-in-time restore Turso gratis hanya 1 hari.',
      pair: 'D1 {{d1}} · Turso {{turso}}', limit: { storage: 'penyimpanan', reads: 'baris dibaca', writes: 'baris ditulis' }, reads: '{{n}} baris dibaca per hari', writes: '{{n}} baris ditulis per hari',
      last: 'Backup terakhir {{age}}: {{status}}', noBackup: 'Belum ada backup', ready: 'Siap restore: {{name}}', notReady: 'Belum ada yang bisa di-restore',
    },
    one: {
      back: 'Semua database', range: 'Rentang', d7: '7 hari', d30: '30 hari', d365: '1 tahun', traffic: 'Lalu lintas', limit: 'Batas gratis {{n}} per hari, untuk seluruh akun.', storage: 'Penyimpanan', statements: 'Perintah terberat, 24 jam terakhir',
      noStatements: 'Penyedia tidak melaporkan perintah untuk database ini.', statementsFailed: 'Penyedia tidak memberikan perintahnya.', read: 'Baris dibaca', written: 'Baris ditulis', returned: 'Dibaca per hasil', index: 'Mungkin kurang index',
      events: 'Kejadian', noEvents: 'Belum ada gangguan atau pemutusan.', rename: 'Nama', apps: 'Dipakai oleh', noApps: 'Tambahkan aplikasi di Apps dulu.', saveName: 'Simpan', hide: 'Sembunyikan', unhide: 'Tampilkan lagi', remove: 'Hapus', removeTitle: 'Hapus {{name}}?', removeText: 'Token dan riwayat yang disimpan dihapus. Databasenya tidak disentuh.',
      region: 'Region {{region}}', group: 'Grup {{group}}', latency: 'Menjawab dalam {{n}} ms', objects: '{{tables}} tabel, {{indexes}} index',
    },
    viz: {
      sizes: 'Ukuran database',
      sizesLabel: 'Ukuran penyimpanan pada {{count}} database',
      tablesLabel: 'Jumlah tabel pada {{count}} database',
      trafficLabel: 'Baca dan tulis dari waktu ke waktu untuk {{name}}',
      storageLabel: 'Pertumbuhan dan proyeksi penyimpanan untuk {{name}}',
    },
  },
} satisfies typeof en

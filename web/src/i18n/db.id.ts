import type en from './db.en'

export default {
  db: {
    lead: 'Kesehatan dan pemakaian semua database. Hanya angka: Orbit tidak pernah membaca baris dan tidak punya konsol SQL.',
    none: 'Belum ada database.', provider: { cloudflare: 'Cloudflare', turso: 'Turso', custom: 'Lainnya' }, kind: { d1: 'D1', r2: 'Bucket R2', do: 'Durable Object', libsql: 'libSQL' },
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
    setup: { turso: 'Untuk Turso, set secret Worker ORBIT_TURSO_TOKEN (scope read) dan ORBIT_TURSO_ORG.', cloudflare: 'Untuk Cloudflare, set ORBIT_CF_ANALYTICS_TOKEN dan ORBIT_CF_ACCOUNT_ID.' },
    add: {
      title: 'Tambah database', d1: 'Beri nama database D1', d1Note: 'Tempel hasil npx wrangler d1 list. Hanya id dan nama yang dibaca.', paste: 'Hasil wrangler d1 list', save: 'Simpan nama', named: 'Dinamai',
      custom: 'Server libSQL sendiri', customNote: 'Passkey akan diminta. Orbit hanya menjalankan perintah ini, tiap 15 menit:', tokenNote: 'Pakai token baca saja jika ada: token penuh bisa membaca baris, walau Orbit tidak pernah memintanya.',
      name: 'Nama', url: 'Alamat (libsql:// atau https://)', token: 'Token database', test: 'Tes lalu tambah', vault: 'Set dulu secret Worker ORBIT_VAULT_KEY. Token hanya disimpan terenkripsi.',
    },
    one: {
      back: 'Semua database', range: 'Rentang', d7: '7 hari', d30: '30 hari', d365: '1 tahun', traffic: 'Lalu lintas', limit: 'Batas gratis {{n}} per hari, untuk seluruh akun.', storage: 'Penyimpanan', statements: 'Perintah terberat, 24 jam terakhir',
      noStatements: 'Penyedia tidak melaporkan perintah untuk database ini.', statementsFailed: 'Penyedia tidak memberikan perintahnya.', read: 'Baris dibaca', written: 'Baris ditulis', returned: 'Dibaca per hasil', index: 'Mungkin kurang index',
      events: 'Kejadian', noEvents: 'Belum ada gangguan atau pemutusan.', rename: 'Nama', apps: 'Dipakai oleh', noApps: 'Tambahkan aplikasi di Apps dulu.', saveName: 'Simpan', hide: 'Sembunyikan', unhide: 'Tampilkan lagi', remove: 'Hapus', removeTitle: 'Hapus {{name}}?', removeText: 'Token dan riwayat yang disimpan dihapus. Databasenya tidak disentuh.',
      backup: 'Tidak ada informasi backup.', region: 'Region {{region}}', group: 'Grup {{group}}', latency: 'Menjawab dalam {{n}} ms', objects: '{{tables}} tabel, {{indexes}} index',
    },
  },
} satisfies typeof en

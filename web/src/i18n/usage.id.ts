export default {
  usage: {
    lead: 'Seberapa banyak batas gratis Cloudflare kamu yang terpakai. Batas harian direset pukul 00:00 UTC (07:00 WIB).',
    setup: 'Token analitik belum ada. Buat API token Cloudflare dengan izin Account Analytics: Read, lalu jalankan "wrangler secret put ORBIT_CF_ANALYTICS_TOKEN" dan isi ORBIT_CF_ACCOUNT_ID. Lihat docs/DEPLOY.md, Usage.',
    none: 'Belum ada angka. Data pertama masuk dalam 15 menit.',
    now: 'Sekarang', of: '{{used}} dari {{limit}}', per: { day: 'hari ini', month: 'bulan ini', total: 'tersimpan' }, unknown: 'Belum terukur',
    forecast: 'Dengan laju ini: {{value}} saat reset',
    metric: {
      'd1.rowsWritten': 'Baris D1 ditulis', 'd1.rowsRead': 'Baris D1 dibaca', 'd1.bytes': 'Penyimpanan D1', 'workers.requests': 'Request Workers', 'workers.errors': 'Error Workers', 'workers.subrequests': 'Subrequest Workers',
      'do.requests': 'Request Durable Object', 'do.rowsWritten': 'Baris Durable Object ditulis', 'do.rowsRead': 'Baris Durable Object dibaca', 'do.bytes': 'Penyimpanan Durable Object',
      'r2.classA': 'Operasi R2 kelas A', 'r2.classB': 'Operasi R2 kelas B', 'r2.bytes': 'Penyimpanan R2', 'github.actionsMinutes': 'Menit GitHub Actions',
    },
    history: 'Riwayat', what: 'Metrik', span: 'Rentang', d31: '31 hari', d365: '1 tahun', chart: '{{name}} per hari', split: 'Per sumber, hari terakhir', name: 'Sumber', value: 'Jumlah',
    writes: 'Query yang paling banyak menulis, 24 jam terakhir', reads: 'Query yang paling banyak membaca, 24 jam terakhir', statement: 'Query', runs: 'Jalan', rowsRead: 'Baris dibaca', rowsWritten: 'Baris ditulis', efficiency: 'Hasil per baris dibaca',
    database: 'Database', part: { d1: 'Operasi D1', d1_size: 'Penyimpanan D1', d1_queries: 'Statement D1', workers: 'Workers', do: 'Durable Objects', do_rows: 'Baris Durable Object', do_size: 'Penyimpanan Durable Object', r2: 'Operasi R2', r2_size: 'Penyimpanan R2' },
    partial: 'Sebagian angka tidak bisa dibaca', error: '{{part}}: {{error}}',
    vizProjection: 'Proyeksi tren 7 hari',
  },
} as const

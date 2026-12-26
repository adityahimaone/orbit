import type en from './costs.en'

const id: typeof en = {
  costs: {
    lead: 'Yang kamu bayar, dan seberapa banyak AI yang dipakai.',
    next: 'Jatuh tempo bulan depan ({{month}})', average: 'Rata-rata per bulan', averageNote: 'Biaya tahunan dibagi 12.', none: 'Belum ada yang dijumlahkan',
    subscriptions: 'Langganan', subscriptionsNote: 'Dari nominal di Renewal. Mata uang tidak dikonversi.', empty: 'Tambahkan entri dengan nominal seperti USD 20 atau Rp 150.000 di Renewal.', open: 'Buka Renewal',
    unread_one: '{{count}} entri nominalnya tidak terbaca dan tidak masuk total.', unread_other: '{{count}} entri nominalnya tidak terbaca dan tidak masuk total.',
    noAmount: 'nominal tidak terbaca', perMonth: '{{value}} per bulan', once: 'sekali bayar',
    ai: 'Pemakaian AI', aiNote: '30 hari terakhir, dari 9Router di VPS-mu.', aiEmpty: '9Router belum tersambung. Atur di agent VPS: lihat docs/DEPLOY.md.',
    tokens: 'Token', requests: 'Request', estimate: 'Estimasi harga API', estimateNote: 'Biaya trafik ini kalau dihitung dengan harga resmi API. Ini bukan tagihanmu.',
    assistants: 'Asisten coding', assistantsNote: '90 hari terakhir, dihitung Orbit Link di komputermu.',
    assistantsEmpty: 'Belum ada komputer yang melapor. Di Mac jalankan "orbit-link usage on": lihat docs/DEPLOY.md.',
    assistantsEstimate: 'Pakai harga resmi API, bukan tagihanmu. 9Router bisa melihat trafik yang sama, jadi jangan dijumlahkan.',
    assistant: 'Asisten', sessions: 'Sesi', share: 'Porsi', others: 'Lainnya', noAssistantUse: 'Tidak ada pemakaian dalam 90 hari terakhir.',
    unpriced: '{{tokens}} token tidak diketahui harganya dan tidak masuk estimasi.', balance: 'Saldo {{name}}: {{value}}',
    dailyCost: 'Estimasi biaya per hari', breakdown: 'Token dan biaya', cached: 'Input dari cache', uncached: 'Input tanpa cache', savings: 'Hemat dari cache', byType: 'Biaya per jenis', cacheRead: 'Baca cache', cacheWrite: 'Tulis cache',
    problem: {
      t3_missing: 'T3 Code tidak ditemukan, jadi asisten yang dihitungnya tidak ada.', t3_not_running: 'T3 Code tidak berjalan.', t3_failed: 'T3 Code gagal melaporkan pemakaian.',
      unreadable: 'Sebagian riwayat {{tool}} tidak terbaca.', access_needed: 'Nyalakan "Show in Usage" untuk {{tool}} di T3 Code.', balance_failed: 'Saldo {{tool}} tidak terbaca.', too_many: 'Riwayat terlalu banyak: hari paling lama tidak disertakan.',
    },
    daily: 'Token per hari', models: 'Model', model: 'Model', provider: 'Penyedia', input: 'Input', output: 'Output', noTraffic: 'Tidak ada request dalam 30 hari terakhir.',
  },
}
export default id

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
    daily: 'Token per hari', models: 'Model', model: 'Model', provider: 'Penyedia', input: 'Input', output: 'Output', noTraffic: 'Tidak ada request dalam 30 hari terakhir.',
  },
}
export default id

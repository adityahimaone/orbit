export default {
  gateway: {
    lead: 'Gateway model AI milikmu: yang dipakai, yang dikeluarkan, dan yang sedang istirahat.',
    note: 'Dari kiriman orbit-gateway tiap 15 menit. Biaya dihitung dari harga di config-nya, bukan dari tagihan.',
    empty: 'Gateway belum pernah melapor. Buat token dengan scope "gateway" lalu isi bagian orbit di config-nya: lihat deploy/README.md di orbit-gateway.',
    range: 'Rentang waktu', week: '7 hari', month: '30 hari',
    traffic: 'Lalu lintas', requests: 'Permintaan', tokens: 'Token', cost: 'Biaya', errors: 'Galat', unpriced_one: '{{count}} permintaan memakai model tanpa harga dan tidak masuk biaya.', unpriced_other: '{{count}} permintaan memakai model tanpa harga dan tidak masuk biaya.',
    daily: 'Biaya per hari', dailyRequests: 'Permintaan per hari', noTraffic: 'Tidak ada permintaan di rentang ini.',
    by: 'Kelompokkan', provider: 'Provider', model: 'Model', agentKey: 'Kunci agen',
    keys: 'Kunci agen', keysNote: 'Pengeluaran hari ini dibanding batas harian. Batas diatur di config gateway.', spent: '{{spent}} dari {{budget}} hari ini', spentFree: '{{spent}} hari ini, tanpa batas', off: 'Dimatikan', over: 'Batas tercapai',
    providers: 'Provider', keyCount_one: '{{count}} kunci', keyCount_other: '{{count}} kunci', mayTrain: 'Boleh melatih model dari prompt-mu', ready: 'Siap', resting: 'Istirahat',
    combos: 'Combo', noCombos: 'Belum ada combo di config.',
    restingTitle: 'Sedang istirahat', until: 'sampai {{time}}', stale: 'Ini laporan terakhir, bukan kondisi sekarang.',
    reason: { key_rejected: 'Kunci ditolak', out_of_credit: 'Saldo habis', model_not_found: 'Model tidak ditemukan', rate_limited: 'Kena batas laju', provider_error: 'Provider bermasalah' },
    strategy: { fallback: 'Berurutan', round_robin: 'Bergiliran', sticky: 'Tetap di satu', cheapest: 'Termurah dulu', fastest: 'Tercepat dulu' },
  },
}

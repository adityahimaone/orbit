import type en from './jev.en'

export default {
  jev: {
    lead: 'Apa yang Orbit tanyakan ke Jev, biayanya, dan seberapa yakin jawabannya. Dihitung oleh Orbit; tagihannya ada di konsol TypeSafe.',
    setup: 'Jev belum disiapkan. Buat key di console.typesafe.ai/keys lalu simpan sebagai secret Worker ORBIT_JEV_KEY (npx wrangler secret put ORBIT_JEV_KEY).',
    console: 'Konsol TypeSafe',
    today: 'Hari ini (WIB)', month: '30 hari terakhir', calls: 'Panggilan', tokens: 'Token masuk', cost: 'Biaya', p95: 'p95, 24 jam terakhir', low: 'Jawaban ragu', errors: 'Panggilan gagal',
    ofCap: 'dari batas {{cap}}', estimate: 'dengan harga daftar', share_one: '{{count}} panggilan', share_other: '{{count}} panggilan', ms: '{{n}} ms',
    history: 'Panggilan per hari', chart: 'Panggilan per hari selama 30 hari', byFeature: 'Per fitur, 30 hari', model: 'Model {{model}}', modelNote: 'Versi tetap, supaya jawabannya tidak berubah diam-diam.',
    feature: { security: 'Keamanan', playground: 'Uji coba', mcp: 'Agent (MCP)', mail: 'Email', today: 'Hari ini' },
    log: { title: 'Panggilan', feature: 'Fitur', outcome: 'Hasil', all: 'Semua', ok: 'Terjawab', failed: 'Gagal', unsure: 'Hanya yang ragu', when: 'Kapan', caller: 'Siapa', tokens: 'Token', time: 'Waktu', confidence: 'Keyakinan terendah', result: 'Hasil', more: 'Tampilkan lagi', details: 'Lihat jawaban', noAnswers: 'Tidak ada jawaban: panggilannya gagal.', empty: 'Tidak ada panggilan yang cocok dengan filter.', clear: 'Hapus filter', never: 'Belum ada panggilan.', try: 'Buka uji coba' },
    play: {
      title: 'Tanya Jev', lead: 'Tulis teks dan pertanyaannya. Yang kamu ketik di sini tidak disimpan.', state: 'Teks yang dinilai', statePlaceholder: 'Tempel pesan, baris log, tiket…',
      type: 'Bentuk jawaban', choice: 'Pilih satu', rate: 'Nilai bertingkat', noul: 'Ya atau tidak', instructions: 'Pertanyaan', instructionsPlaceholder: 'Tim mana yang harus menangani ini?',
      options: 'Pilihan, satu per baris: nama: kapan berlaku', levels: 'Tingkatan, satu per baris, mulai terendah', ask: 'Tanya', asking: 'Bertanya…', answer: 'Jawaban',
      yes: 'Ya', probability: 'Peluang ya', confidence: 'Keyakinan {{pct}}%', score: 'Nilai {{score}} dari {{max}}', unsure: 'Di bawah batas {{pct}}% milikmu: cek sendiri.', used: '{{tokens}} token masuk',
      badOptions: 'Tulis minimal dua baris.',
    },
    viz: {
      historyAria: 'Panggilan Jev harian, jawaban ragu, dan panggilan gagal selama 30 hari terakhir',
      tokensAria: 'Porsi token masuk per fitur selama 30 hari terakhir',
      probAria: 'Peluang pilihan untuk {{name}}',
    },
  },
} satisfies typeof en

import type en from './mail.en'

export default {
  mail: { search: 'Cari di email yang dimuat', noMatch: 'Tidak ada email yang cocok.',
    lead: 'Email dari koneksi Gmail Anda, disortir dengan aturan. Orbit hanya membaca: tidak pernah mengirim, menghapus, atau menandai apa pun di Gmail.',
    keep: 'Pengirim dan subjek disimpan terenkripsi selama {{days}} hari. Isi email tidak pernah disimpan.',
    empty: 'Tidak ada apa-apa.', none: 'Belum ada akun email.', setup: 'Tambah akun', more: 'Email lama tidak ditampilkan. Tandai selesai atau saring agar daftarnya lebih pendek.',
    box: { label: 'Tampilkan', all: 'Terbuka', review: 'Periksa', done: 'Selesai' },
    level: { label: 'Tingkat', urgent: 'Mendesak', important: 'Penting', normal: 'Biasa', low: 'Rendah' },
    category: { label: 'Kategori', all: 'Semua kategori', security: 'Keamanan', money: 'Keuangan', dev: 'Dev', personal: 'Pribadi', newsletter: 'Buletin', promotion: 'Promosi', social: 'Sosial', other: 'Lainnya' },
    account: { label: 'Akun', all: 'Semua akun', work: 'Kerja', personal: 'Pribadi' },
    why: { rule: 'Aturan Anda: {{rule}}', builtin: 'Aturan bawaan: {{name}}', jev: 'Jev, yakin {{pct}}%', manual: 'Anda yang menetapkan', none: 'Tidak ada aturan yang cocok' },
    builtin: { promotions: 'promosi Gmail', social: 'sosial Gmail', security: 'kata keamanan', dev: 'layanan developer', money: 'kata keuangan', newsletter: 'pengirim otomatis', personal: 'pribadi Gmail' },
    unread: 'Belum dibaca', check: 'Periksa ini', from: 'Dari', to: 'Kepada: {{to}}', toMore: '+{{count}} lainnya', hideRecipients: 'Sembunyikan', select: 'Pilih email untuk membacanya.', reading: 'Mengambil dari Gmail…', truncated: 'Dipotong. Buka Gmail untuk sisanya.', link: 'Tautan dibuka di tab baru. Orbit tidak pernah mengirim atau mengubah apa pun di Gmail.',
    view: { label: 'Tampilan pesan', html: 'Format asli', text: 'Teks polos', frame: 'Isi email', imagesBlocked_one: '1 gambar eksternal disembunyikan demi privasi.', imagesBlocked_other: '{{count}} gambar eksternal disembunyikan demi privasi.', openGmail: 'Buka di Gmail', earlier_one: '1 pesan sebelumnya', earlier_other: '{{count}} pesan sebelumnya', expandMessage: 'Tampilkan pesan', collapseMessage: 'Sembunyikan pesan' },
    clearFilters: 'Hapus filter', count_one: '{{count}} email', count_other: '{{count}} email',
    done: 'Selesai', reopen: 'Buka lagi', doneHint: 'Hanya di Orbit. Gmail tidak diubah.',
    alwaysSender: 'Selalu begini untuk pengirim ini', alwaysDomain: 'Selalu begini untuk {{domain}}',
    toRenewal: 'Tambah ke Renewals', toCard: 'Tambah kartu', board: 'Papan', cardAdded: 'Kartu ditambahkan',
    keys: 'Tombol: j dan k pindah, Enter buka, e selesai, l tingkat, c kategori, v tampilan.',
    state: {
      stale: 'Lama: terakhir sinkron {{age}}.', never: 'Sinkron pertama belum jalan.', syncNow: 'Sinkronkan', synced: 'Sinkron {{age}}', failed: '{{name}}: {{error}}',
      missing: '{{name}} menunggu Anda menyetujui {{tools}} di MCP hub, Tools.', approve: 'Buka tools',
    },
    accounts: {
      title: 'Akun email', add: 'Tambah akun', addNote: 'Pilih koneksi Gmail dari MCP hub dan tentukan jenisnya. Passkey akan diminta.', connection: 'Koneksi Gmail', kind: 'Jenis', choose: 'Pilih…',
      noConnection: 'Tidak ada koneksi Gmail yang bebas. Hubungkan dulu di MCP hub.', connect: 'Buka MCP hub',
      workNote: 'Akun kerja: hanya pengirim, subjek, dan tanggal yang disimpan, tidak ada yang dikirim ke Jev, dan agen tidak punya tool email. Pastikan kantor mengizinkannya.',
      jev: 'Biarkan Jev menyortir yang tidak dikenal aturan', jevNote: 'Mengirim pengirim, subjek, dan cuplikan ke TypeSafe, tanpa kode dan tautan. Tidak pernah isinya.', jevOff: 'Jev belum disiapkan.', noJevWork: 'Selalu mati untuk email kerja.',
      remove: 'Hapus', removeTitle: 'Hapus {{name}} dari Email?', removeText: 'Yang disimpan Orbit tentang email ini dihapus. Gmail dan koneksinya tetap ada.', vault: 'Set dulu secret Worker ORBIT_VAULT_KEY. Email hanya disimpan terenkripsi.',
    },
    rules: {
      title: 'Aturan Anda', lead: 'Diperiksa lebih dulu, dari atas ke bawah. Yang cocok pertama menang.', empty: 'Belum ada aturan. Ubah tingkat sebuah email dan Orbit akan menawarkannya.', add: 'Aturan baru',
      field: 'Lihat', from: 'Alamat pengirim', domain: 'Domain pengirim', subject: 'Subjek', op: 'Caranya', is: 'sama persis', contains: 'mengandung', value: 'Nilai',
      try: 'Coba', tried: 'Cocok dengan {{count}} dari {{of}} email terakhir.', hits: 'cocok {{count}} kali', delete: 'Hapus', text: '{{field}} {{op}} “{{value}}” → {{category}}, {{level}}',
    },
    digest: { byCategory: 'Menurut kategori', mapAria: 'Jumlah email menurut kategori', title: '24 jam terakhir', top: 'Mendesak dan penting', nothing: 'Tidak ada yang mendesak atau penting.', counts: 'Per akun dan kategori', review: '{{count}} perlu diperiksa', mails: 'Email', unread: 'Belum dibaca', vizTitle: 'Rincian email', byCategoryLevel: 'Menurut urgensi', barAria: 'Volume email per kategori dan tingkat kepentingan' },
  },
} satisfies typeof en

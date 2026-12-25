import type en from './context.en'

const words: typeof en = {
  context: {
    lead: 'Siapa kamu, bagaimana agent harus bekerja denganmu, dan apa yang sudah mereka pelajari. File-nya ada di vault Obsidian.',
    hubOff: 'MCP hub sedang mati, padahal catatanmu dijangkau lewat situ. Nyalakan di Pengaturan, Modul.',
    setupTitle: 'Sambungkan vault', setupLead: 'Orbit membaca satu folder vault lewat server catatan di MCP hub. Langkah lengkapnya ada di docs/context.md.',
    setup1: 'Di komputer yang menjalankan braind, beri Orbit token yang hanya boleh membaca dan menulis folder context.', setup2: 'Tambahkan ke link.json sebagai server tersendiri, lalu sambungkan di MCP hub, bagian Komputer.', setup3: 'Taruh USER.md dan PERSONA.md di folder itu, lalu pilih servernya di bawah.',
    starterUser: 'Contoh USER.md', starterPersona: 'Contoh PERSONA.md', openHub: 'Buka Komputer',
    server: 'Server catatan', none: 'Pilih server', folder: 'Folder di vault', save: 'Simpan', saved: 'Sumber disimpan.', disconnect: 'Putuskan', disconnectText: 'Orbit melupakan salinannya. File di vault tetap ada.', disconnected: 'Diputuskan.',
    noServers: 'Belum ada server dengan tool catatan yang tersambung.', source: 'Sumber', change: 'Ubah',
    readers: 'Agent yang punya koneksi Orbit', noReaders: 'Belum ada agent dengan koneksi Orbit. Tambahkan di MCP hub, Agent, lalu izinkan context_get, memory_search, dan memory_propose.',
    blockedNote: 'Agent tidak pernah bisa menulis sendiri lewat server ini.',
    writeUnsupported: 'Penulisan mati: server catatan ini belum bisa menolak menimpa file yang sudah berubah. Baris yang disetujui menunggu di sini. Salin ke Obsidian, atau tulis setelah braind diperbarui.',
    writeBlocked: 'Penulisan mati: write_memory tidak dibagikan atau diblokir di MCP hub. Baris yang disetujui menunggu di sini.',
    queue: 'Menunggu kamu', queueNote_one: '{{count}} usulan', queueNote_other: '{{count}} usulan', queueEmpty: 'Tidak ada yang perlu diputuskan. Usulan memory dari agent muncul di sini.',
    from: 'Dari {{agent}}, {{age}}', reason: 'Alasan: {{reason}}', replaces: 'Menggantikan: {{text}}', caution: 'Agent ini baru saja membaca teks tulisan orang lain.',
    approve: 'Setujui', approveEdit: 'Ubah', reject: 'Tolak', discard: 'Buang', write: 'Tulis ke vault', copy: 'Salin baris',
    editTitle: 'Ubah sebelum menyetujui', editText: 'Memory', editHint: 'Satu baris', copied: 'Tersalin.', copyFailed: 'Gagal menyalin.',
    approved: 'Disetujui, belum ditulis', written: 'Sudah ditulis', rejected: 'Ditolak', done: 'Terjawab.', wrote: 'Ditulis ke vault.',
    memories: 'Memory', memoriesNote_one: '{{count}} baris', memoriesNote_other: '{{count}} baris', search: 'Cari memory', searchHint: 'Kata atau proyek',
    more: 'Tampilkan lagi', noMemories: 'Belum ada memory.', noMatch: 'Tidak ada yang cocok.', pinned: 'Disematkan',
    files: 'File', found: 'Ada', missing: 'Tidak ditemukan', secret: 'Tidak disalin: sepertinya berisi key atau token', too_large: 'Tidak disalin: lebih dari 64 KB', open: 'Baca',
    neverRead: 'Belum dibaca dari vault. Pastikan komputernya online, lalu muat ulang.', syncNow: 'Sinkronkan', synced: 'Tersinkron.', stale: 'Salinan lama. Agent diberi tahu.',
    noneFound: 'Tidak ada file yang ditemukan. Pastikan file-nya ada dan tokennya boleh membaca folder itu.',
    kind: { profile: 'Profil', preference: 'Preferensi', decision: 'Keputusan', fact: 'Fakta', project: 'Proyek' },
  },
  errors: {
    context_hub_off: 'MCP hub sedang mati.', context_not_shared: 'Server catatan tidak menawarkan get_note, atau diblokir di MCP hub.', context_sign_in: 'Server catatan menolak tokennya.',
    context_unclear: 'Jawaban server catatan tidak dipahami Orbit.', context_refused: 'Server catatan menolak menulis. Periksa folder tulis tokennya.', context_changed: 'File berubah saat ditulis. Coba lagi.',
    context_gone: 'Memory yang mau diganti sudah tidak ada. Tolak usulan ini.', context_secret: 'Sepertinya berisi key atau token.', context_office: 'Urusan kantor tidak masuk Orbit.', context_text: 'Tulis satu baris, 3 sampai 500 karakter.',
    context_folder: 'Folder ini tidak bisa dipakai. Keys, Finance, Work, dan Personal tidak dibaca.', context_write_off: 'Penulisan ke vault sedang mati.', context_answered: 'Usulan ini sudah dijawab.', context_not_set_up: 'Belum ada vault yang tersambung.',
  },
}
export default words

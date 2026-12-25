import type en from './t3.en'

export default {
  t3: {
    lead: 'Thread coding di komputermu. T3 Code mengerjakannya di sana, Orbit menampilkannya dan meneruskan permintaanmu.',
    hubOff: 'Hub MCP dimatikan, padahal T3 Code diakses lewat hub itu. Nyalakan di Pengaturan, Modul.',
    setupTitle: 'Hubungkan T3 Code', setupLead: 'Orbit mengakses T3 Code lewat Orbit Link di komputermu. Langkah lengkapnya ada di docs/DEPLOY.md, bagian T3 Code.',
    setup1: 'Tambahkan T3 Code ke link.json di komputer tempat T3 Code berjalan.', setup2: 'Masuk dari sana. T3 Code menanyakan seberapa banyak yang boleh dilakukan Orbit, dan Orbit Link menyimpan token di komputer itu.', setup3: 'Mulai ulang Orbit Link, lalu pilih T3 Code di hub MCP, bagian Komputer.',
    terminal: 'Perintah untuk terminal', openHub: 'Buka Komputer',
    read: 'Dibaca {{age}}', neverRead: 'Belum dibaca', old: 'Terakhir dibaca {{age}}. {{reason}}', off: 'Server ini dimatikan di hub MCP.',
    choose: 'Proyek', chooseTitle: 'Proyek yang boleh dilihat Orbit', chooseLead: 'Orbit hanya membaca dan mengontrol proyek yang kamu pilih, paling banyak {{max}}. Nama proyek lain tidak disimpan.',
    officeHidden_one: '{{count}} proyek kantor tidak ditampilkan. Pekerjaan kantor tetap di luar Orbit.', officeHidden_other: '{{count}} proyek kantor tidak ditampilkan. Pekerjaan kantor tetap di luar Orbit.', noGit: 'Alamat Git tidak terlihat, jadi Orbit tidak tahu apakah ini pekerjaan kantor.', noProjects: 'Tidak ada proyek T3 Code yang bisa dipilih.',
    chosen: 'Proyek disimpan.', none: 'Belum ada proyek yang dipilih. Pilih yang boleh dilihat Orbit.', noThreads: 'Tidak ada thread terbuka di proyek yang dipilih.',
    thread: 'Thread', project: 'Proyek', status: 'Status', updated: 'Berubah', pr: 'Pull request',
    state: { idle: 'Diam', preparing: 'Menyiapkan', queued: 'Antre', starting: 'Memulai', running: 'Berjalan', waiting: 'Menunggumu', completed: 'Selesai', interrupted: 'Dihentikan', failed: 'Gagal', cancelled: 'Dibatalkan', rolled_back: 'Dikembalikan' },
    mode: { 'approval-required': 'Diawasi', 'auto-accept-edits': 'Terima edit', auto: 'Otomatis', 'full-access': 'Akses penuh' },
    modeNote: { 'approval-required': 'Bertanya di T3 Code sebelum menjalankan perintah dan mengedit.', 'auto-accept-edits': 'Mengedit file sendiri, bertanya sebelum tindakan lain.', auto: 'Menentukan sendiri mana yang aman dan menanyakan sisanya.' },
    start: 'Mulai thread', message: 'Apa yang harus dikerjakan?', messageHint: 'Jelaskan tugasnya', title: 'Judul (opsional)', modeLabel: 'Seberapa bebas bekerja', model: 'Model', modelDefault: 'Bawaan proyek',
    branch: 'Branch dasar untuk worktree terpisah (opsional)', branchHint: 'Kosong berarti bekerja di folder proyek', startGo: 'Mulai', started: 'Thread dimulai.',
    you: 'Kamu', agent: 'Agent', cut: 'Dipersingkat. Pesan lengkapnya ada di T3 Code.', earlier: 'Hanya pesan terbaru yang ditampilkan.', noMessages: 'Belum ada pesan.',
    reply: 'Pesan', replyHint: 'Tulis langkah berikutnya', send: 'Kirim', sent: 'Pesan terkirim.', refresh: 'Baca lagi',
    stop: 'Hentikan', stopTitle: 'Hentikan thread ini?', stopText: 'T3 Code menghentikan yang sedang dikerjakan {{name}}. Perubahan yang sudah dibuat tetap ada.', stopped: 'T3 Code diminta berhenti.',
    waitingNote: 'Thread ini menunggu jawaban atau izin. Izin hanya bisa diberikan di T3 Code sendiri.',
    viz: { title: 'Aktivitas thread', note: '{{threads}} thread di {{groups}} grup', aria: 'Status thread pada {{count}} thread', },
  },
  errors: {
    t3_hub_off: 'Hub MCP dimatikan.', t3_not_shared: 'Ini diblokir di hub MCP, atau tidak dibagikan oleh komputer.', t3_sign_in: 'T3 Code menolak login ini. Jalankan lagi orbit-link sign-in di komputer.',
    t3_refused: 'T3 Code menolak permintaan ini.', t3_invalid_request: 'T3 Code tidak menerima ini. Periksa apakah branch dasarnya ada, dan pilih model kalau proyek tidak punya bawaan.', t3_unclear: 'Orbit tidak memahami jawaban T3 Code.', t3_capability_denied: 'Orbit hanya boleh membaca di T3 Code. Masuk lagi dan pilih Supervised atau lebih.',
    t3_runtime_mode_escalation_denied: 'Kamu tidak mengizinkan Orbit bekerja sebebas ini di T3 Code. Pilih mode yang lebih ketat.', t3_thread_not_found: 'Thread ini sudah tidak ada di T3 Code.', t3_thread_not_sendable: 'Thread ini sedang tidak menerima pesan.',
    t3_provider_unavailable: 'Agent untuk thread ini tidak tersedia di komputer.', t3_model_unavailable: 'Model ini tidak tersedia. Pilih yang lain.', t3_project_not_found: 'Proyek ini tidak bisa dipilih.',
    t3_too_many_projects: 'Terlalu banyak proyek dipilih. Keluarkan satu dulu.', t3_message_length: 'Tulis pesan paling banyak 20.000 karakter.',
  },
} satisfies typeof en

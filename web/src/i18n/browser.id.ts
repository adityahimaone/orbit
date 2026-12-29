import type en from './browser.en'

const id: typeof en = {
  browser: {
    lead: 'Browser yang dikendalikan agent-mu. Jalan di komputermu sendiri, dan bisa kamu tonton atau ambil alih kapan saja.',
    hubOff: 'MCP hub sedang mati, padahal browser dijangkau lewat situ. Nyalakan di Pengaturan, Modul.',
    setupTitle: 'Hubungkan browser', setupLead: 'Jalankan orbit-browser di komputer yang punya Docker, lalu bagikan lewat Orbit Link. Langkahnya ada di README repository orbit-browser.',
    openHub: 'Buka Komputer',
    off: 'Server ini dimatikan di MCP hub.', read: 'Dibaca {{age}}', neverRead: 'Belum dibaca', old: 'Terakhir dibaca {{age}}. {{reason}}',
    stopAll: 'Hentikan semua', stoppedAll: 'Semua browser dihentikan.',
    running: 'Berjalan', noneRunning: 'Tidak ada browser yang berjalan.', startedAt: 'mulai {{age}}',
    working: 'Dipegang agent', waiting: 'Menunggumu: {{reason}}',
    watch: 'Tonton', watchTitle: 'Tampilan langsung', watchLead: 'Terbuka di tab baru. Kamu bisa klik dan mengetik di sana.', openLive: 'Buka tampilan langsung', ready: 'Tampilan langsung siap.',
    resume: 'Kembalikan', resumeTitle: 'Kembalikan ke agent', note: 'Pesan untuk agent (opsional)', resumed: 'Sudah dikembalikan.',
    stop: 'Hentikan', stopped: 'Browser dihentikan. Login-nya tersimpan.',
    profiles: 'Profil', noProfiles: 'Belum ada profil. Satu profil menyimpan login sendiri dan menentukan ke mana agent boleh pergi.', add: 'Profil baru', edit: 'Ubah', remove: 'Hapus', open: 'Jalankan', opened: 'Browser dijalankan.',
    removeTitle: 'Hapus {{name}}?', removeText: 'Cookie dan login-nya dihapus dari komputer itu. Tidak bisa dibatalkan.', removed: 'Profil dihapus.', saved: 'Profil disimpan.',
    name: 'Nama', id: 'Id', idHint: 'Huruf kecil, angka, dan tanda hubung', level: 'Yang boleh dilakukan agent', route: 'Keluar lewat',
    levelName: { sandbox: 'Sandbox', 'signed-in': 'Sudah login', watch: 'Hanya lihat' },
    levelNote: { sandbox: 'Semua situs dan semua alat, tanpa akun.', 'signed-in': 'Hanya situs di bawah. Bisa klik dan mengetik, tidak bisa menjalankan script.', watch: 'Bisa membuka dan membaca halaman, itu saja.' },
    routeDirect: 'Komputer itu sendiri',
    domains: 'Situs', domainsHint: 'example.com, lalu Enter',
    accounts: 'Akun dari Bitwarden', accountsOff: 'Bitwarden belum diatur di komputer itu.', addAccount: 'Tambah akun', removeAccount: 'Hapus akun', accountId: 'Id', accountLabel: 'Label', accountItem: 'Id item Bitwarden',
    watches: 'Halaman yang dipantau', noWatches: 'Belum ada halaman yang dipantau. Pantauan membaca satu halaman secara berkala dan menunjukkan yang berubah.', addWatch: 'Pantau halaman', watchSaved: 'Pantauan disimpan.',
    url: 'Alamat', profile: 'Profil', every: 'Seberapa sering', minutes: 'Tiap {{n}} menit', everyName: { '15': 'Tiap 15 menit', '60': 'Tiap jam', '360': 'Tiap 6 jam', '1440': 'Tiap hari' },
    contains: 'Hanya baris berisi (opsional)', containsHint: 'Contoh: Harga', changed: 'Berubah {{age}}', added: 'Baru: {{line}}', gone: 'Hilang: {{line}}',
    markSeen: 'Tandai dilihat', seen: 'Ditandai sudah dilihat.', check: 'Baca sekarang', checking: 'Membaca…', checked: 'Halaman dibaca.', removeWatchText: 'Halaman tidak dibaca lagi. Bacaan terakhirnya dihapus.',
    flows: 'Alur', noFlows: 'Belum ada alur yang direkam. Minta agent merekam satu tugas, lalu jalankan lagi dari sini.', steps: '{{n}} langkah', run: 'Jalankan', runningFlow: 'Berjalan…', ran: 'Alur selesai. Browser-nya tetap terbuka.', removeFlowText: 'Langkah yang direkam dihapus dari komputer itu.', deleted: 'Dihapus.',
    activity: 'Aktivitas', noActivity: 'Belum ada.', ok: 'Berhasil', failed: 'Gagal',
  },
  errors: {
    browser_hub_off: 'MCP hub sedang mati.', browser_not_shared: 'Ini diblokir di MCP hub, atau komputernya tidak membagikannya.', browser_sign_in: 'Browser menolak token. Cek ORBIT_BROWSER_TOKEN di komputer itu.',
    browser_refused: 'Browser menolak ini.', browser_busy: 'Profil itu sedang dipakai. Hentikan browser-nya dulu.', browser_flow_stopped: 'Alur berhenti di tengah. Tonton browser-nya untuk melihat di mana.', browser_full: 'Semua sesi browser sedang dipakai. Hentikan satu dulu.', browser_route: 'Komputer itu tidak punya rute tersebut.', browser_gone: 'Browser ini sudah tidak berjalan.', browser_domains: 'Situs ditulis sebagai nama host saja seperti example.com, dan profil yang sudah login butuh minimal satu.', browser_unclear: 'Browser memberi jawaban yang tidak dipahami Orbit.',
  },
}
export default id
